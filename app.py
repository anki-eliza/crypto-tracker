from datetime import datetime, timezone
import json
import os
from pathlib import Path
import threading
import time
from flask import Flask, jsonify, render_template, request
import requests

app = Flask(__name__)

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
TARGETS_FILE = DATA_DIR / "targets.json"
HISTORY_FILE = DATA_DIR / "history.json"

API_URL = (
    "https://api.coingecko.com/api/v3/simple/price"
    "?ids=bitcoin,ethereum,solana"
    "&vs_currencies=usd"
    "&include_24hr_change=true"
)

VALID_COINS = ("bitcoin", "ethereum", "solana")
CACHE_TTL_SECONDS = 30
SNAPSHOT_MIN_INTERVAL_SECONDS = 30
MAX_HISTORY_AGE_SECONDS = 30 * 24 * 60 * 60
MAX_HISTORY_ENTRIES = 50000

RANGE_WINDOWS_SECONDS = {
    "1H": 60 * 60,
    "6H": 6 * 60 * 60,
    "24H": 24 * 60 * 60,
    "7D": 7 * 24 * 60 * 60,
    "30D": 30 * 24 * 60 * 60,
}

state_lock = threading.Lock()
server_start_time = time.time()


def ensure_data_dir():
    DATA_DIR.mkdir(parents=True, exist_ok=True)


def default_targets():
    return {
        coin: {
            "targetPrice": None,
            "condition": "above",
            "enabled": False,
            "triggered": False,
            "triggeredAt": None,
            "updatedAt": None,
        }
        for coin in VALID_COINS
    }


def load_targets():
    ensure_data_dir()
    defaults = default_targets()
    if not TARGETS_FILE.exists():
        TARGETS_FILE.write_text(json.dumps(defaults, indent=2), encoding="utf-8")
        return defaults
    try:
        parsed = json.loads(TARGETS_FILE.read_text(encoding="utf-8"))
        if isinstance(parsed, dict):
            for coin in VALID_COINS:
                entry = parsed.get(coin)
                if isinstance(entry, dict):
                    tp = entry.get("targetPrice")
                    defaults[coin] = {
                        "targetPrice": float(tp) if isinstance(tp, (int, float)) and tp > 0 else None,
                        "condition": "below" if entry.get("condition") == "below" else "above",
                        "enabled": bool(entry.get("enabled", False)),
                        "triggered": bool(entry.get("triggered", False)),
                        "triggeredAt": entry.get("triggeredAt") if isinstance(entry.get("triggeredAt"), str) else None,
                        "updatedAt": entry.get("updatedAt") if isinstance(entry.get("updatedAt"), str) else None,
                    }
    except Exception as exc:
        print(f"Warning: failed to load targets.json: {exc}")
    return defaults


def save_targets(data):
    ensure_data_dir()
    TARGETS_FILE.write_text(json.dumps(data, indent=2), encoding="utf-8")


def load_history():
    ensure_data_dir()
    if not HISTORY_FILE.exists():
        HISTORY_FILE.write_text("[]", encoding="utf-8")
        return []
    try:
        parsed = json.loads(HISTORY_FILE.read_text(encoding="utf-8"))
        if not isinstance(parsed, list):
            return []
        cutoff_ms = (time.time() - MAX_HISTORY_AGE_SECONDS) * 1000
        return [
            item
            for item in parsed
            if isinstance(item, dict)
            and isinstance(item.get("timestamp"), (int, float))
            and item["timestamp"] >= cutoff_ms
            and all(isinstance(item.get(c), (int, float)) for c in VALID_COINS)
        ]
    except Exception as exc:
        print(f"Warning: failed to load history.json: {exc}")
        return []


def save_history(items):
    ensure_data_dir()
    HISTORY_FILE.write_text(json.dumps(items), encoding="utf-8")


targets = load_targets()
price_history = load_history()

cached_prices = None
cache_timestamp = 0.0
last_successful_fetch_iso = None
last_successful_fetch_formatted = None
last_price_fetch_error = None
last_snapshot_recorded_ms = price_history[-1]["timestamp"] if price_history else 0

display_control = {
    "mode": "auto",
    "coin": None,
    "expires_at": None,
    "updated_at": datetime.now(timezone.utc).isoformat(),
}

esp32_telemetry = {
    "last_seen": None,
    "last_seen_iso": None,
    "displayed_coin": None,
    "display_mode": None,
    "buzzer_active": False,
    "last_buzzer_alert": None,
    "last_buzzer_alert_at": None,
}


def format_timestamp(dt=None):
    if dt is None:
        dt = datetime.now()
    return dt.strftime("%d %b %Y %H:%M:%S")


def is_valid_prices(data):
    if not isinstance(data, dict):
        return False
    for coin in VALID_COINS:
        entry = data.get(coin)
        if not isinstance(entry, dict):
            return False
        usd = entry.get("usd")
        if not isinstance(usd, (int, float)) or usd <= 0:
            return False
    return True


def evaluate_targets(prices):
    changed = False
    now_iso = datetime.now(timezone.utc).isoformat()
    for coin in VALID_COINS:
        cfg = targets[coin]
        current_price = prices[coin]["usd"]
        target_price = cfg["targetPrice"]
        if not cfg["enabled"] or target_price is None or target_price <= 0:
            continue

        condition_met = (
            current_price >= target_price
            if cfg["condition"] == "above"
            else current_price <= target_price
        )
        if condition_met and not cfg["triggered"]:
            cfg["triggered"] = True
            cfg["triggeredAt"] = now_iso
            changed = True
        elif not condition_met and cfg["triggered"]:
            cfg["triggered"] = False
            cfg["triggeredAt"] = None
            changed = True

    if changed:
        save_targets(targets)


def record_price_snapshot(prices):
    global price_history, last_snapshot_recorded_ms
    now_ms = int(time.time() * 1000)
    if now_ms - last_snapshot_recorded_ms < SNAPSHOT_MIN_INTERVAL_SECONDS * 1000:
        return

    snapshot = {
        "timestamp": now_ms,
        "iso": datetime.now(timezone.utc).isoformat(),
        "bitcoin": prices["bitcoin"]["usd"],
        "ethereum": prices["ethereum"]["usd"],
        "solana": prices["solana"]["usd"],
    }
    price_history.append(snapshot)
    last_snapshot_recorded_ms = now_ms

    cutoff_ms = now_ms - (MAX_HISTORY_AGE_SECONDS * 1000)
    if len(price_history) > MAX_HISTORY_ENTRIES or price_history[0]["timestamp"] < cutoff_ms:
        price_history = [s for s in price_history if s["timestamp"] >= cutoff_ms][-MAX_HISTORY_ENTRIES:]

    save_history(price_history)


def get_prices(force_fresh=False):
    global cached_prices, cache_timestamp, last_successful_fetch_iso
    global last_successful_fetch_formatted, last_price_fetch_error

    now = time.time()
    with state_lock:
        if not force_fresh and cached_prices is not None and (now - cache_timestamp) < CACHE_TTL_SECONDS:
            return cached_prices, False, None

    try:
        resp = requests.get(API_URL, headers={"Accept": "application/json"}, timeout=6)
        if resp.status_code != 200:
            msg = (
                "CoinGecko rate limit reached (HTTP 429)"
                if resp.status_code == 429
                else f"CoinGecko API returned HTTP {resp.status_code}"
            )
            with state_lock:
                last_price_fetch_error = msg
                return cached_prices, cached_prices is not None, msg

        raw = resp.json()
        if not is_valid_prices(raw):
            msg = "Unexpected price payload from CoinGecko"
            with state_lock:
                last_price_fetch_error = msg
                return cached_prices, cached_prices is not None, msg

        normalized = {}
        for coin in VALID_COINS:
            change = raw[coin].get("usd_24h_change")
            normalized[coin] = {
                "usd": float(raw[coin]["usd"]),
                "usd_24h_change": float(change) if isinstance(change, (int, float)) else None,
            }

        with state_lock:
            cached_prices = normalized
            cache_timestamp = now
            last_successful_fetch_iso = datetime.now(timezone.utc).isoformat()
            last_successful_fetch_formatted = format_timestamp()
            last_price_fetch_error = None
            evaluate_targets(normalized)
            record_price_snapshot(normalized)
            return normalized, False, None

    except Exception as exc:
        msg = f"Network timeout or error: {exc}"
        with state_lock:
            last_price_fetch_error = msg
            return cached_prices, cached_prices is not None, msg


def record_esp32_visit_if_detected():
    ua = (request.headers.get("User-Agent") or "").lower()
    device_header = (request.headers.get("X-Device-Type") or "").lower()
    source_query = (request.args.get("source") or "").lower()

    if device_header == "esp32" or source_query == "esp32" or "esp32" in ua or "arduino" in ua:
        with state_lock:
            esp32_telemetry["last_seen"] = time.time()
            esp32_telemetry["last_seen_iso"] = datetime.now(timezone.utc).isoformat()


def get_esp32_connection_state():
    last_seen = esp32_telemetry["last_seen"]
    if last_seen is None:
        return "disconnected"
    age = time.time() - last_seen
    if age <= 15:
        return "connected"
    if age <= 35:
        return "connecting"
    return "disconnected"


def check_display_expiry():
    if (
        display_control["mode"] == "manual"
        and display_control["expires_at"] is not None
        and time.time() >= display_control["expires_at"]
    ):
        display_control["mode"] = "auto"
        display_control["coin"] = None
        display_control["expires_at"] = None
        display_control["updated_at"] = datetime.now(timezone.utc).isoformat()


def background_price_poller():
    while True:
        get_prices(force_fresh=True)
        time.sleep(60)


@app.route("/")
def home():
    prices, stale, error = get_prices()
    updated = last_successful_fetch_formatted or "Waiting for price feed"
    return render_template(
        "index.html",
        updated=updated,
        prices_available=prices is not None,
        stale=stale,
        price_error=error,
        btc=prices["bitcoin"]["usd"] if prices else None,
        btc_change=prices["bitcoin"]["usd_24h_change"] if prices else None,
        eth=prices["ethereum"]["usd"] if prices else None,
        eth_change=prices["ethereum"]["usd_24h_change"] if prices else None,
        sol=prices["solana"]["usd"] if prices else None,
        sol_change=prices["solana"]["usd_24h_change"] if prices else None,
        initial_targets=targets,
        initial_display={"mode": display_control["mode"], "coin": display_control["coin"]},
    )


@app.route("/api/prices", methods=["GET"])
def api_prices():
    record_esp32_visit_if_detected()
    prices, stale, error = get_prices()
    if prices is None:
        return jsonify({
            "available": False,
            "stale": False,
            "error": error or "Price data currently unavailable",
            "last_updated": last_successful_fetch_formatted or "Unavailable",
            "last_updated_iso": last_successful_fetch_iso,
        }), 503

    return jsonify({
        "available": True,
        "stale": stale,
        "error": error,
        "bitcoin": prices["bitcoin"],
        "ethereum": prices["ethereum"],
        "solana": prices["solana"],
        "last_updated": last_successful_fetch_formatted or format_timestamp(),
        "last_updated_iso": last_successful_fetch_iso,
    })


@app.route("/api/display", methods=["POST"])
def set_display():
    body = request.get_json(silent=True) or {}
    requested_mode = str(body.get("mode", "")).lower()
    requested_coin = str(body.get("coin", "")).lower()
    duration = body.get("durationSeconds")

    with state_lock:
        if requested_mode == "auto":
            display_control["mode"] = "auto"
            display_control["coin"] = None
            display_control["expires_at"] = None
            display_control["updated_at"] = datetime.now(timezone.utc).isoformat()
            return jsonify({
                "status": "success",
                "mode": display_control["mode"],
                "coin": display_control["coin"],
                "updated_at": display_control["updated_at"],
            })

        if requested_coin not in VALID_COINS:
            return jsonify({
                "status": "error",
                "message": "Invalid coin selection. Expected bitcoin, ethereum, or solana.",
            }), 400

        display_control["mode"] = "manual"
        display_control["coin"] = requested_coin
        display_control["expires_at"] = (
            time.time() + float(duration)
            if isinstance(duration, (int, float)) and duration > 0
            else None
        )
        display_control["updated_at"] = datetime.now(timezone.utc).isoformat()
        return jsonify({
            "status": "success",
            "mode": display_control["mode"],
            "coin": display_control["coin"],
            "updated_at": display_control["updated_at"],
        })


@app.route("/api/display", methods=["GET"])
def get_display():
    record_esp32_visit_if_detected()
    with state_lock:
        check_display_expiry()
        return jsonify({
            "mode": display_control["mode"],
            "coin": display_control["coin"],
            "updated_at": display_control["updated_at"],
        })


@app.route("/api/targets", methods=["GET"])
def get_targets():
    record_esp32_visit_if_detected()
    with state_lock:
        return jsonify(targets)


@app.route("/api/targets", methods=["POST"])
def update_target():
    body = request.get_json(silent=True) or {}
    coin = str(body.get("coin", "")).lower()
    if coin not in VALID_COINS:
        return jsonify({
            "status": "error",
            "message": "Invalid coin. Expected bitcoin, ethereum, or solana.",
        }), 400

    with state_lock:
        current = targets[coin]
        if body.get("reset") is True:
            current["triggered"] = False
            current["triggeredAt"] = None
            current["updatedAt"] = datetime.now(timezone.utc).isoformat()
            save_targets(targets)
            return jsonify({"status": "success", "coin": coin, "target": current, "targets": targets})

        next_price = current["targetPrice"]
        if "targetPrice" in body:
            raw_tp = body.get("targetPrice")
            if raw_tp is None or raw_tp == "":
                next_price = None
            else:
                try:
                    parsed = float(raw_tp)
                    if parsed <= 0 or parsed > 100_000_000:
                        raise ValueError()
                    next_price = parsed
                except (TypeError, ValueError):
                    return jsonify({
                        "status": "error",
                        "message": "Target price must be a positive number.",
                    }), 400

        next_condition = current["condition"]
        if isinstance(body.get("condition"), str):
            cond = body["condition"].lower()
            if cond not in ("above", "below"):
                return jsonify({
                    "status": "error",
                    "message": "Condition must be 'above' or 'below'.",
                }), 400
            next_condition = cond

        next_enabled = bool(body["enabled"]) if isinstance(body.get("enabled"), bool) else current["enabled"]
        if next_enabled and (next_price is None or next_price <= 0):
            return jsonify({
                "status": "error",
                "message": "Set a valid positive target price before enabling an alert.",
            }), 400

        targets[coin] = {
            "targetPrice": next_price,
            "condition": next_condition,
            "enabled": next_enabled,
            "triggered": False,
            "triggeredAt": None,
            "updatedAt": datetime.now(timezone.utc).isoformat(),
        }

        if cached_prices is not None:
            evaluate_targets(cached_prices)
        save_targets(targets)

        return jsonify({
            "status": "success",
            "coin": coin,
            "target": targets[coin],
            "targets": targets,
        })


@app.route("/api/status", methods=["GET"])
def get_status():
    with state_lock:
        check_display_expiry()
        esp_state = get_esp32_connection_state()
        is_online = esp_state in ("connected", "connecting")

        if not is_online:
            buzzer_status = "Unavailable (ESP32 offline)"
        elif esp32_telemetry["buzzer_active"] and esp32_telemetry["last_buzzer_alert"]:
            buzzer_status = f"Alert active ({esp32_telemetry['last_buzzer_alert']})"
        elif esp32_telemetry["last_buzzer_alert"]:
            buzzer_status = f"Standby (Last: {esp32_telemetry['last_buzzer_alert']})"
        else:
            buzzer_status = "Standby (Idle)"

        last_comm_fmt = (
            format_timestamp(datetime.fromtimestamp(esp32_telemetry["last_seen"]))
            if esp32_telemetry["last_seen"] is not None
            else "Never"
        )

        return jsonify({
            "server": {
                "status": "connected",
                "uptimeSeconds": int(time.time() - server_start_time),
                "lastSuccessfulPriceFetch": last_successful_fetch_formatted or "Never",
                "lastSuccessfulPriceFetchIso": last_successful_fetch_iso,
                "priceFetchStatus": "error" if last_price_fetch_error else ("ok" if cached_prices else "pending"),
                "priceFetchError": last_price_fetch_error,
                "snapshotCount": len(price_history),
            },
            "esp32": {
                "status": esp_state,
                "lastCommunication": esp32_telemetry["last_seen_iso"],
                "lastCommunicationFormatted": last_comm_fmt,
                "displayedCoin": esp32_telemetry["displayed_coin"] if is_online else None,
                "displayMode": display_control["mode"],
                "buzzerStatus": buzzer_status,
                "lastBuzzerAlert": esp32_telemetry["last_buzzer_alert"],
                "lastBuzzerAlertAt": esp32_telemetry["last_buzzer_alert_at"],
            },
            "display": {
                "mode": display_control["mode"],
                "coin": display_control["coin"],
                "updated_at": display_control["updated_at"],
            },
        })


@app.route("/api/status", methods=["POST"])
def post_status():
    body = request.get_json(silent=True) or {}
    now_iso = datetime.now(timezone.utc).isoformat()
    with state_lock:
        esp32_telemetry["last_seen"] = time.time()
        esp32_telemetry["last_seen_iso"] = now_iso
        if isinstance(body.get("displayedCoin"), str) and body["displayedCoin"]:
            esp32_telemetry["displayed_coin"] = body["displayedCoin"][:16]
        if isinstance(body.get("displayMode"), str):
            esp32_telemetry["display_mode"] = body["displayMode"][:16]
        if isinstance(body.get("buzzerActive"), bool):
            esp32_telemetry["buzzer_active"] = body["buzzerActive"]
        if isinstance(body.get("alertCoin"), str) and body["alertCoin"]:
            esp32_telemetry["last_buzzer_alert"] = body["alertCoin"][:16]
            esp32_telemetry["last_buzzer_alert_at"] = now_iso
    return jsonify({"status": "success", "receivedAt": now_iso})


@app.route("/api/history", methods=["GET"])
def get_history():
    range_param = (request.args.get("range") or "24H").upper()
    range_key = range_param if range_param in RANGE_WINDOWS_SECONDS else "24H"
    cutoff_ms = (time.time() - RANGE_WINDOWS_SECONDS[range_key]) * 1000

    with state_lock:
        filtered = [s for s in price_history if s["timestamp"] >= cutoff_ms]
        total = len(price_history)

    return jsonify({
        "range": range_key,
        "count": len(filtered),
        "totalStored": total,
        "sufficient": len(filtered) >= 2,
        "snapshots": filtered,
    })


if __name__ == "__main__":
    poller = threading.Thread(target=background_price_poller, daemon=True)
    poller.start()
    port = int(os.environ.get("PORT", 5000))
    app.run(host="0.0.0.0", port=port, debug=False, use_reloader=False)
