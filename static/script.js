(() => {
  const COINS = ["bitcoin", "ethereum", "solana"];
  const COIN_META = {
    bitcoin: { name: "Bitcoin", symbol: "BTC", color: "#06b6d4", chartEl: "chart-btc", emptyEl: "chart-btc-empty" },
    ethereum: { name: "Ethereum", symbol: "ETH", color: "#8b5cf6", chartEl: "chart-eth", emptyEl: "chart-eth-empty" },
    solana: { name: "Solana", symbol: "SOL", color: "#10b981", chartEl: "chart-sol", emptyEl: "chart-sol-empty" }
  };

  const state = {
    prices: null,
    targets: (window.__INITIAL_STATE__ && window.__INITIAL_STATE__.targets) || {},
    display: (window.__INITIAL_STATE__ && window.__INITIAL_STATE__.display) || { mode: "auto", coin: null },
    historyRange: "24H",
    historyData: null,
    oledRequestInFlight: false,
    dismissedAlertKey: null
  };

  function formatUsd(value) {
    if (typeof value !== "number" || !Number.isFinite(value)) return "Unavailable";
    const decimals = value >= 100 ? 2 : 2;
    return "$" + value.toLocaleString("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
  }

  function formatSignedUsd(value) {
    if (typeof value !== "number" || !Number.isFinite(value)) return "—";
    const sign = value >= 0 ? "+" : "-";
    return sign + "$" + Math.abs(value).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function setStatusIndicator(el, statusText, mode) {
    if (!el) return;
    el.classList.remove("status-connected", "status-connecting", "status-disconnected");
    if (mode === "connected") el.classList.add("status-connected");
    else if (mode === "connecting") el.classList.add("status-connecting");
    else el.classList.add("status-disconnected");

    const labelEl = el.querySelector(".status-label");
    if (labelEl) labelEl.textContent = statusText;
  }

  function updateChangeElement(elementId, value) {
    const el = document.getElementById(elementId);
    if (!el) return;

    el.classList.remove("change-up", "change-down", "change-neutral");
    if (typeof value !== "number" || !Number.isFinite(value)) {
      el.classList.add("change-neutral");
      el.textContent = "Unavailable";
      return;
    }

    if (value >= 0) {
      el.classList.add("change-up");
      el.textContent = `▲ ${value.toFixed(2)}%`;
    } else {
      el.classList.add("change-down");
      el.textContent = `▼ ${Math.abs(value).toFixed(2)}%`;
    }
  }

  function updateOverviewCards() {
    const prices = state.prices;
    const prefixMap = { bitcoin: "btc", ethereum: "eth", solana: "sol" };

    for (const coin of COINS) {
      const prefix = prefixMap[coin];
      const coinPriceData = prices && prices[coin];
      const priceEl = document.getElementById(`${prefix}-price`);
      const targetEl = document.getElementById(`${prefix}-card-target`);
      const distEl = document.getElementById(`${prefix}-card-distance`);
      const alertEl = document.getElementById(`${prefix}-card-alert-status`);
      const updatedEl = document.getElementById(`${prefix}-card-updated`);

      const usd = coinPriceData && typeof coinPriceData.usd === "number" ? coinPriceData.usd : null;
      const change = coinPriceData && typeof coinPriceData.usd_24h_change === "number" ? coinPriceData.usd_24h_change : null;

      if (priceEl) {
        priceEl.textContent = usd !== null ? formatUsd(usd) : "Unavailable";
      }
      updateChangeElement(`${prefix}-change`, change);

      if (updatedEl && prices && prices.last_updated) {
        updatedEl.textContent = prices.last_updated;
      }

      const cfg = state.targets[coin];
      if (!cfg || cfg.targetPrice === null) {
        if (targetEl) targetEl.textContent = "Not set";
        if (distEl) distEl.textContent = "—";
        if (alertEl) {
          alertEl.textContent = "Disabled";
          alertEl.className = "target-status-disabled";
        }
        continue;
      }

      if (targetEl) {
        const condLabel = cfg.condition === "below" ? "≤" : "≥";
        targetEl.textContent = `${condLabel} ${formatUsd(cfg.targetPrice)}`;
      }

      if (distEl) {
        if (usd !== null) {
          const diff = usd - cfg.targetPrice;
          const pct = (diff / cfg.targetPrice) * 100;
          distEl.textContent = `${formatSignedUsd(diff)} (${diff >= 0 ? "+" : ""}${pct.toFixed(2)}%)`;
        } else {
          distEl.textContent = "—";
        }
      }

      if (alertEl) {
        if (!cfg.enabled) {
          alertEl.textContent = "Disabled";
          alertEl.className = "target-status-disabled";
        } else if (cfg.triggered) {
          alertEl.textContent = "Target Reached";
          alertEl.className = "target-status-reached";
        } else {
          alertEl.textContent = "Waiting";
          alertEl.className = "target-status-waiting";
        }
      }
    }

    updateAlertBanner();
  }

  function updateAlertBanner() {
    const banner = document.getElementById("alert-banner");
    const msgEl = document.getElementById("alert-banner-message");
    if (!banner || !msgEl) return;

    const triggeredCoins = COINS.filter((c) => {
      const cfg = state.targets[c];
      return cfg && cfg.enabled && cfg.triggered && cfg.targetPrice !== null;
    });

    if (triggeredCoins.length === 0) {
      banner.classList.add("hidden");
      state.dismissedAlertKey = null;
      return;
    }

    const alertKey = triggeredCoins
      .map((c) => `${c}:${state.targets[c].targetPrice}:${state.targets[c].condition}`)
      .join("|");

    if (state.dismissedAlertKey === alertKey) {
      banner.classList.add("hidden");
      return;
    }

    const summaries = triggeredCoins.map((c) => {
      const cfg = state.targets[c];
      const condText = cfg.condition === "below" ? "at or below" : "at or above";
      const liveUsd = state.prices && state.prices[c] ? formatUsd(state.prices[c].usd) : "live price";
      return `${COIN_META[c].name} (${COIN_META[c].symbol}) reached ${liveUsd} (${condText} target ${formatUsd(cfg.targetPrice)})`;
    });

    msgEl.textContent = summaries.join(" · ");
    banner.classList.remove("hidden");
  }

  function renderOledControls() {
    const mode = state.display.mode === "manual" ? "manual" : "auto";
    const coin = state.display.coin;

    const modeReadout = document.getElementById("oled-mode-readout");
    const activeModeEl = document.getElementById("oled-active-mode");
    const selectedCoinEl = document.getElementById("oled-selected-coin");

    if (modeReadout) {
      modeReadout.textContent = mode === "manual" ? "Manual Mode" : "Automatic Mode";
    }
    if (activeModeEl) {
      activeModeEl.textContent = mode === "manual" ? "Manual" : "Automatic";
    }
    if (selectedCoinEl) {
      selectedCoinEl.textContent =
        mode === "manual" && coin && COIN_META[coin]
          ? `${COIN_META[coin].name} (${COIN_META[coin].symbol})`
          : "Auto-Rotating (BTC / ETH / SOL)";
    }

    document.querySelectorAll(".btn-coin-ctrl").forEach((btn) => {
      const btnCoin = btn.getAttribute("data-oled-coin");
      btn.classList.toggle("active", mode === "manual" && coin === btnCoin);
      btn.disabled = state.oledRequestInFlight;
    });

    const autoBtn = document.getElementById("btn-oled-auto");
    if (autoBtn) {
      autoBtn.classList.toggle("active", mode === "auto");
      autoBtn.disabled = state.oledRequestInFlight;
    }
  }

  function setOledFeedback(message, type, loading = false) {
    const spinner = document.getElementById("oled-spinner");
    const textEl = document.getElementById("oled-feedback-text");
    if (spinner) spinner.classList.toggle("hidden", !loading);
    if (textEl) {
      textEl.textContent = message;
      textEl.className = "";
      if (type === "success") textEl.classList.add("feedback-success");
      else if (type === "error") textEl.classList.add("feedback-error");
    }
  }

  async function sendDisplayCommand(payload) {
    if (state.oledRequestInFlight) return;
    state.oledRequestInFlight = true;
    renderOledControls();
    setOledFeedback("Sending display command...", "info", true);

    try {
      const res = await fetch("/api/display", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const data = await res.json();

      if (!res.ok || data.status !== "success") {
        throw new Error(data.message || "Failed to update OLED display");
      }

      state.display = {
        mode: data.mode,
        coin: data.coin
      };
      const label =
        data.mode === "auto"
          ? "Automatic rotation enabled on OLED."
          : `OLED set to ${COIN_META[data.coin].name}.`;
      setOledFeedback(label, "success", false);
      await fetchStatus();
    } catch (err) {
      setOledFeedback(err instanceof Error ? err.message : "Request failed", "error", false);
    } finally {
      state.oledRequestInFlight = false;
      renderOledControls();
    }
  }

  function renderTargetsManager() {
    for (const coin of COINS) {
      const cfg = state.targets[coin] || {
        targetPrice: null,
        condition: "above",
        enabled: false,
        triggered: false
      };

      const input = document.getElementById(`target-input-${coin}`);
      const condSelect = document.getElementById(`target-cond-${coin}`);
      const statusEl = document.getElementById(`target-status-${coin}`);
      const toggleBtn = document.getElementById(`target-toggle-${coin}`);
      const resetBtn = document.getElementById(`target-reset-${coin}`);

      if (input && document.activeElement !== input) {
        input.value = cfg.targetPrice !== null ? String(cfg.targetPrice) : "";
      }
      if (condSelect && document.activeElement !== condSelect) {
        condSelect.value = cfg.condition === "below" ? "below" : "above";
      }

      if (statusEl) {
        statusEl.className = "target-status-text";
        if (!cfg.enabled) {
          statusEl.textContent = "Disabled";
          statusEl.classList.add("target-status-disabled");
        } else if (cfg.triggered) {
          statusEl.textContent = "Target Reached";
          statusEl.classList.add("target-status-reached");
        } else {
          statusEl.textContent = "Waiting";
          statusEl.classList.add("target-status-waiting");
        }
      }

      if (toggleBtn) {
        toggleBtn.textContent = cfg.enabled ? "Disable Alert" : "Enable Alert";
      }
      if (resetBtn) {
        resetBtn.classList.toggle("hidden", !cfg.triggered);
      }
    }
  }

  function setTargetFeedback(coin, message, isError = false) {
    const el = document.getElementById(`target-feedback-${coin}`);
    if (!el) return;
    el.textContent = message;
    el.className = "target-feedback " + (isError ? "feedback-error" : "feedback-success");
  }

  async function saveTarget(coin, overrides = {}) {
    const input = document.getElementById(`target-input-${coin}`);
    const condSelect = document.getElementById(`target-cond-${coin}`);
    const existing = state.targets[coin] || { enabled: false };

    const rawVal = input ? input.value.trim() : "";
    const parsedPrice = rawVal === "" ? null : Number(rawVal);
    const condition = condSelect ? condSelect.value : "above";
    const nextEnabled =
      typeof overrides.enabled === "boolean" ? overrides.enabled : existing.enabled;

    if (rawVal !== "" && (!Number.isFinite(parsedPrice) || parsedPrice <= 0)) {
      setTargetFeedback(coin, "Enter a valid positive USD target price.", true);
      return;
    }

    if (nextEnabled && (parsedPrice === null || parsedPrice <= 0)) {
      setTargetFeedback(coin, "Set a target price before enabling the alert.", true);
      return;
    }

    try {
      const res = await fetch("/api/targets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          coin,
          targetPrice: parsedPrice,
          condition,
          enabled: nextEnabled,
          ...overrides
        })
      });
      const data = await res.json();
      if (!res.ok || data.status !== "success") {
        throw new Error(data.message || "Failed to save target");
      }

      state.targets = data.targets;
      renderTargetsManager();
      updateOverviewCards();
      renderCharts();
      setTargetFeedback(coin, overrides.reset ? "Alert reset." : "Target configuration saved.");
    } catch (err) {
      setTargetFeedback(coin, err instanceof Error ? err.message : "Failed to save target", true);
    }
  }

  function renderCharts() {
    if (typeof window.Plotly === "undefined" || !state.historyData) return;

    const snapshots = state.historyData.snapshots || [];
    const sufficient = snapshots.length >= 2;
    const rangeLabel = state.historyData.range || state.historyRange;

    const metaEl = document.getElementById("history-meta");
    if (metaEl) {
      metaEl.textContent =
        `Range ${rangeLabel}: ${snapshots.length} real API snapshots (${state.historyData.totalStored} total stored)`;
    }

    const baseLayout = {
      paper_bgcolor: "rgba(0,0,0,0)",
      plot_bgcolor: "rgba(10,16,27,0.65)",
      font: {
        family: "Plus Jakarta Sans, sans-serif",
        color: "#94a3b8",
        size: 12
      },
      margin: { t: 14, r: 18, b: 40, l: 58 },
      xaxis: {
        gridcolor: "rgba(148,163,184,0.1)",
        zerolinecolor: "rgba(148,163,184,0.15)",
        type: "date"
      },
      yaxis: {
        gridcolor: "rgba(148,163,184,0.1)",
        zerolinecolor: "rgba(148,163,184,0.15)"
      },
      hovermode: "x unified",
      showlegend: true,
      legend: {
        orientation: "h",
        y: 1.12,
        x: 0,
        font: { color: "#e2e8f0", size: 11 }
      }
    };

    const plotConfig = {
      responsive: true,
      displaylogo: false,
      modeBarButtonsToRemove: ["lasso2d", "select2d"]
    };

    // Individual Charts
    for (const coin of COINS) {
      const meta = COIN_META[coin];
      const chartDiv = document.getElementById(meta.chartEl);
      const emptyDiv = document.getElementById(meta.emptyEl);
      if (!chartDiv || !emptyDiv) continue;

      if (!sufficient) {
        chartDiv.classList.add("hidden");
        emptyDiv.classList.remove("hidden");
        const desc = emptyDiv.querySelector(".chart-empty-desc");
        if (desc) {
          desc.textContent =
            `${snapshots.length} snapshot recorded in the ${rangeLabel} window. ` +
            `At least 2 live API snapshots are required to plot a trend line; updates record automatically every 30–60s.`;
        }
        continue;
      }

      emptyDiv.classList.add("hidden");
      chartDiv.classList.remove("hidden");

      const x = snapshots.map((s) => new Date(s.timestamp));
      const y = snapshots.map((s) => s[coin]);

      const traces = [
        {
          x,
          y,
          type: "scatter",
          mode: "lines+markers",
          name: `${meta.symbol} USD`,
          line: { color: meta.color, width: 2.2 },
          marker: { size: 4, color: meta.color },
          hovertemplate: `%{x|%d %b %H:%M:%S}<br><b>$${meta.symbol}:</b> $%{y:,.2f}<extra></extra>`
        }
      ];

      const cfg = state.targets[coin];
      if (cfg && cfg.enabled && cfg.targetPrice !== null) {
        traces.push({
          x: [x[0], x[x.length - 1]],
          y: [cfg.targetPrice, cfg.targetPrice],
          type: "scatter",
          mode: "lines",
          name: `Target ($${cfg.targetPrice.toLocaleString("en-US")})`,
          line: { color: "#f59e0b", width: 1.5, dash: "dash" },
          hoverinfo: "skip"
        });
      }

      window.Plotly.react(
        chartDiv,
        traces,
        {
          ...baseLayout,
          yaxis: {
            ...baseLayout.yaxis,
            tickprefix: "$",
            title: { text: "USD", font: { size: 11 } }
          }
        },
        plotConfig
      );
    }

    // Combined Comparison Chart
    const combinedDiv = document.getElementById("chart-combined");
    const combinedEmpty = document.getElementById("chart-combined-empty");
    if (combinedDiv && combinedEmpty) {
      const selectedAssets = Array.from(document.querySelectorAll(".compare-toggle"))
        .filter((el) => el.checked)
        .map((el) => el.value);

      if (!sufficient || selectedAssets.length === 0) {
        combinedDiv.classList.add("hidden");
        combinedEmpty.classList.remove("hidden");
        const desc = combinedEmpty.querySelector(".chart-empty-desc");
        if (desc) {
          desc.textContent =
            selectedAssets.length === 0
              ? "Select at least one cryptocurrency above to display the comparison chart."
              : `${snapshots.length} snapshot recorded in the ${rangeLabel} window. Waiting for additional live CoinGecko snapshots.`;
        }
        return;
      }

      combinedEmpty.classList.add("hidden");
      combinedDiv.classList.remove("hidden");

      const x = snapshots.map((s) => new Date(s.timestamp));
      const traces = selectedAssets.map((coin) => {
        const meta = COIN_META[coin];
        const baseVal = snapshots[0][coin] || 1;
        const pctSeries = snapshots.map((s) => ((s[coin] - baseVal) / baseVal) * 100);
        return {
          x,
          y: pctSeries,
          type: "scatter",
          mode: "lines+markers",
          name: `${meta.name} (${meta.symbol})`,
          line: { color: meta.color, width: 2.2 },
          marker: { size: 4 },
          hovertemplate: `%{x|%d %b %H:%M:%S}<br><b>${meta.symbol}:</b> %{y:+.3f}%<extra></extra>`
        };
      });

      window.Plotly.react(
        combinedDiv,
        traces,
        {
          ...baseLayout,
          yaxis: {
            ...baseLayout.yaxis,
            ticksuffix: "%",
            title: { text: "% Change", font: { size: 11 } }
          }
        },
        plotConfig
      );
    }
  }

  async function fetchPrices() {
    const errorBanner = document.getElementById("error-banner");
    const errorText = document.getElementById("error-banner-text");

    try {
      const res = await fetch("/api/prices");
      const data = await res.json();

      if (!res.ok || !data.available) {
        if (errorBanner && errorText) {
          errorText.textContent = data.error || "Live cryptocurrency feed temporarily unavailable.";
          errorBanner.classList.remove("hidden");
        }
        setStatusIndicator(document.getElementById("nav-server-status"), "Connected", "connected");
        return;
      }

      state.prices = data;
      if (errorBanner) {
        if (data.stale && data.error) {
          if (errorText) errorText.textContent = `Showing cached prices (${data.error})`;
          errorBanner.classList.remove("hidden");
        } else {
          errorBanner.classList.add("hidden");
        }
      }

      const navUpdated = document.getElementById("nav-last-updated");
      if (navUpdated && data.last_updated) {
        navUpdated.textContent = data.last_updated;
      }

      setStatusIndicator(document.getElementById("nav-server-status"), "Connected", "connected");
      updateOverviewCards();
    } catch (err) {
      console.error("Failed to fetch prices:", err);
      setStatusIndicator(document.getElementById("nav-server-status"), "Disconnected", "disconnected");
      if (errorBanner && errorText) {
        errorText.textContent = "Unable to reach backend server.";
        errorBanner.classList.remove("hidden");
      }
    }
  }

  async function fetchTargets() {
    try {
      const res = await fetch("/api/targets");
      if (!res.ok) return;
      state.targets = await res.json();
      renderTargetsManager();
      updateOverviewCards();
    } catch (err) {
      console.error("Failed to fetch targets:", err);
    }
  }

  async function fetchStatus() {
    try {
      const res = await fetch("/api/status");
      if (!res.ok) throw new Error("Status unavailable");
      const data = await res.json();

      const espState = data.esp32 && data.esp32.status ? data.esp32.status : "disconnected";
      const espLabel =
        espState === "connected"
          ? "Connected"
          : espState === "connecting"
          ? "Connecting"
          : "Disconnected";

      setStatusIndicator(document.getElementById("nav-esp32-status"), espLabel, espState);
      setStatusIndicator(document.getElementById("hw-esp-badge"), espLabel, espState);
      setStatusIndicator(document.getElementById("nav-server-status"), "Connected", "connected");

      const hwEspStatus = document.getElementById("hw-esp-status");
      const hwLastComm = document.getElementById("hw-last-comm");
      const hwMode = document.getElementById("hw-display-mode");
      const hwCoin = document.getElementById("hw-displayed-coin");
      const hwPriceFetch = document.getElementById("hw-last-price-fetch");
      const hwBuzzer = document.getElementById("hw-buzzer-status");

      if (hwEspStatus) hwEspStatus.textContent = espLabel;
      if (hwLastComm) {
        hwLastComm.textContent = data.esp32.lastCommunicationFormatted || "Never";
      }
      if (hwMode) {
        hwMode.textContent = data.display.mode === "manual" ? "Manual Mode" : "Automatic Mode";
      }
      if (hwCoin) {
        if (espState === "disconnected") {
          hwCoin.textContent = "Unavailable (ESP32 offline)";
        } else if (data.esp32.displayedCoin) {
          hwCoin.textContent = data.esp32.displayedCoin;
        } else if (data.display.mode === "manual" && data.display.coin && COIN_META[data.display.coin]) {
          hwCoin.textContent = COIN_META[data.display.coin].symbol;
        } else {
          hwCoin.textContent = "Auto-Rotating";
        }
      }
      if (hwPriceFetch && data.server) {
        hwPriceFetch.textContent = data.server.lastSuccessfulPriceFetch || "Never";
      }
      if (hwBuzzer && data.esp32) {
        hwBuzzer.textContent = data.esp32.buzzerStatus || "Unavailable (ESP32 offline)";
      }

      if (data.display && !state.oledRequestInFlight) {
        state.display = {
          mode: data.display.mode,
          coin: data.display.coin
        };
        renderOledControls();
      }
    } catch (err) {
      console.error("Failed to fetch hardware status:", err);
      setStatusIndicator(document.getElementById("nav-server-status"), "Disconnected", "disconnected");
    }
  }

  async function fetchHistory() {
    try {
      const res = await fetch(`/api/history?range=${encodeURIComponent(state.historyRange)}`);
      if (!res.ok) return;
      state.historyData = await res.json();
      renderCharts();
    } catch (err) {
      console.error("Failed to fetch history:", err);
    }
  }

  function wireEvents() {
    // Mobile topbar toggle
    const navToggle = document.getElementById("nav-toggle-btn");
    const telemetryBar = document.getElementById("topbar-telemetry");
    if (navToggle && telemetryBar) {
      navToggle.addEventListener("click", () => {
        const isOpen = telemetryBar.classList.toggle("open");
        navToggle.setAttribute("aria-expanded", String(isOpen));
      });
    }

    // Manual price refresh button
    const refreshBtn = document.getElementById("refresh-prices-btn");
    if (refreshBtn) {
      refreshBtn.addEventListener("click", async () => {
        refreshBtn.disabled = true;
        refreshBtn.textContent = "Refreshing...";
        await Promise.all([fetchPrices(), fetchTargets(), fetchHistory()]);
        refreshBtn.disabled = false;
        refreshBtn.textContent = "Refresh Prices";
      });
    }

    // Alert banner dismiss
    const dismissBtn = document.getElementById("alert-banner-dismiss");
    if (dismissBtn) {
      dismissBtn.addEventListener("click", () => {
        const triggeredCoins = COINS.filter((c) => {
          const cfg = state.targets[c];
          return cfg && cfg.enabled && cfg.triggered && cfg.targetPrice !== null;
        });
        state.dismissedAlertKey = triggeredCoins
          .map((c) => `${c}:${state.targets[c].targetPrice}:${state.targets[c].condition}`)
          .join("|");
        const banner = document.getElementById("alert-banner");
        if (banner) banner.classList.add("hidden");
      });
    }

    // Time range selectors
    document.querySelectorAll(".range-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextRange = btn.getAttribute("data-range");
        if (!nextRange || nextRange === state.historyRange) return;
        state.historyRange = nextRange;
        document.querySelectorAll(".range-btn").forEach((b) => {
          b.classList.toggle("active", b === btn);
        });
        void fetchHistory();
      });
    });

    // Comparison asset checkboxes
    document.querySelectorAll(".compare-toggle").forEach((cb) => {
      cb.addEventListener("change", () => {
        renderCharts();
      });
    });

    // OLED control buttons
    document.querySelectorAll(".btn-coin-ctrl").forEach((btn) => {
      btn.addEventListener("click", () => {
        const coin = btn.getAttribute("data-oled-coin");
        if (coin) void sendDisplayCommand({ mode: "manual", coin });
      });
    });

    const autoBtn = document.getElementById("btn-oled-auto");
    if (autoBtn) {
      autoBtn.addEventListener("click", () => {
        void sendDisplayCommand({ mode: "auto" });
      });
    }

    // Target price forms
    document.querySelectorAll(".target-form").forEach((form) => {
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const coin = form.getAttribute("data-coin");
        if (coin) void saveTarget(coin);
      });
    });

    document.querySelectorAll(".target-toggle-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const coin = btn.getAttribute("data-coin");
        if (!coin) return;
        const current = state.targets[coin] || { enabled: false };
        void saveTarget(coin, { enabled: !current.enabled });
      });
    });

    document.querySelectorAll(".target-reset-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const coin = btn.getAttribute("data-coin");
        if (coin) void saveTarget(coin, { reset: true });
      });
    });

    window.addEventListener("resize", () => {
      if (typeof window.Plotly === "undefined") return;
      ["chart-combined", "chart-btc", "chart-eth", "chart-sol"].forEach((id) => {
        const el = document.getElementById(id);
        if (el && !el.classList.contains("hidden")) {
          window.Plotly.Plots.resize(el);
        }
      });
    });
  }

  async function init() {
    wireEvents();
    renderOledControls();
    renderTargetsManager();

    await Promise.all([fetchPrices(), fetchTargets(), fetchStatus(), fetchHistory()]);

    // Synchronize dashboard without full-page reloads
    setInterval(() => {
      void fetchPrices();
      void fetchTargets();
    }, 30_000);

    setInterval(() => {
      void fetchStatus();
    }, 4_000);

    setInterval(() => {
      void fetchHistory();
    }, 30_000);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => void init());
  } else {
    void init();
  }
})();
