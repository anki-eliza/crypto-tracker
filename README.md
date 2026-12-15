# Crypto Tracker — Real-Time Cryptocurrency Monitoring System

A web-based cryptocurrency monitoring system built with **Python, Flask, and ESP32**. It combines a live web dashboard with an IoT-based OLED display and buzzer alerts to monitor cryptocurrency prices and track custom price targets.

The system currently supports **Bitcoin (BTC), Ethereum (ETH), and Solana (SOL)**.

---

## Overview

Crypto Tracker provides a centralized platform for monitoring cryptocurrency prices through an interactive web dashboard and a physical ESP32-based display.

The Flask backend retrieves cryptocurrency market data, maintains historical price records, manages user-defined price targets, and communicates with the ESP32 over a local Wi-Fi network.

The ESP32 receives price and display information from the backend and provides real-time visual and audible feedback.

## Features

### 1. Live Cryptocurrency Dashboard
- Real-time price monitoring for Bitcoin, Ethereum, and Solana.
- Individual cryptocurrency price cards.
- 24-hour price change information.
- Automatic price updates.
- Interactive price visualizations.

### 2. Interactive Price Charts
- Historical cryptocurrency price tracking.
- Interactive charts using Plotly.js.
- Multiple time-range views.
- Visualization of price movements over time.

### 3. Custom Price Alerts
- Set individual target prices for each cryptocurrency.
- Configure Above and Below conditions.
- Enable or disable alerts independently.
- Automatically evaluate target conditions against current market prices.
- Receive audible alerts through the ESP32 when a target is reached.

### 4. ESP32-Based Hardware Integration
- Live cryptocurrency information displayed on an SSD1306 OLED.
- Automatic and manual display modes.
- Automatic rotation between supported cryptocurrencies.
- Passive buzzer for audible notifications.
- Wi-Fi communication between the ESP32 and Flask backend.

### 5. Device Monitoring
- ESP32 connection and activity reporting.
- Current displayed cryptocurrency.
- Display mode information.
- Buzzer activity and alert status.

### 6. Local Data Persistence
- Target configurations stored in JSON files.
- Historical price snapshots maintained locally.
- Historical data retention and time-range filtering.

---

## Technology Stack

| Component | Technology |
|---|---|
| Backend | Python, Flask |
| Frontend | HTML5, CSS3, JavaScript |
| Templating | Jinja2 |
| Interactive charts | Plotly.js |
| HTTP communication | Requests, HTTPClient |
| Microcontroller | ESP32-S3 |
| Display | SSD1306 OLED (128 × 64) |
| Audible alerts | Passive buzzer |
| Data storage | JSON |
| Cryptocurrency data | CoinGecko API |

---

## System Architecture

```text
       CoinGecko API
             |
             v
      Python Flask Backend
             |
       +-----+------+
       |            |
       v            v
 Web Dashboard   JSON Storage
       |            |
       |            |
       +-----+------+
             |
          REST API
             |
             v
          ESP32-S3
             |
       +-----+------+
       |            |
       v            v
    OLED Display  Buzzer
```

### How It Works

1. The Flask backend retrieves cryptocurrency prices from CoinGecko.
2. The backend processes and caches the latest market data.
3. The dashboard displays prices and interactive historical charts.
4. Users configure cryptocurrency price targets through the dashboard.
5. Flask evaluates the configured target conditions.
6. The ESP32 periodically requests price, display, and target information.
7. The OLED displays the selected cryptocurrency, while the buzzer provides audible notifications.
8. The ESP32 reports its operating status to the Flask backend.

---

## Hardware Requirements

| Component | Purpose |
|---|---|
| ESP32-S3 | Main microcontroller |
| SSD1306 OLED 128 × 64 | Cryptocurrency price display |
| Passive buzzer | Audible notifications |
| USB cable | Programming and power |
| Wi-Fi network | Communication with Flask server |

### Hardware Connections

| Component | ESP32-S3 GPIO |
|---|---|
| OLED SDA | GPIO 8 |
| OLED SCL | GPIO 9 |
| Passive buzzer signal | GPIO 4 |
| OLED VCC | Suitable supply voltage for the module |
| OLED GND | GND |
| Buzzer GND | GND |

**Note:** Verify your OLED module's voltage requirements before connecting it.

---

## Software Installation

### Prerequisites

- Python 3.10 or later
- Git
- Arduino IDE
- ESP32 board support package
- USB drivers for your ESP32 board

### 1. Clone the Repository

```bash
git clone https://github.com/anki-eliza/crypto-tracker.git
```

Navigate into the project directory:

```bash
cd crypto-tracker
```

### 2. Create a Virtual Environment

**Windows Command Prompt (CMD):**

```cmd
python -m venv venv
```

Activate it:

```cmd
venv\Scripts\activate.bat
```

### 3. Install Dependencies

```cmd
pip install -r requirements.txt
```

### 4. Run the Flask Application

```cmd
python app.py
```

Open the dashboard in your browser:

```text
http://127.0.0.1:5000
```

The Flask application must remain running while using the dashboard and ESP32 integration.

---

## ESP32 Setup

### 1. Install Arduino Libraries

Install the required libraries through the Arduino IDE Library Manager:

- Adafruit GFX Library
- Adafruit SSD1306
- ArduinoJson
- Any additional libraries included in the firmware's `#include` statements

### 2. Configure Wi-Fi

Open the ESP32 sketch located in:

```text
esp32/Crypto_tracker/
```

Configure your own Wi-Fi credentials and local Flask server address in the firmware.

Use placeholders in any publicly shared example sketch. Never commit actual Wi-Fi passwords or private credentials.

### 3. Configure the Flask Server Address

Find your laptop's local IPv4 address using:

```cmd
ipconfig
```

Update the ESP32 API URLs to use the laptop's local IP address and Flask port `5000`.

For example:

```text
http://YOUR_LAPTOP_IP:5000/api/prices
```

Do not use `localhost` or `127.0.0.1` in the ESP32 firmware because those addresses refer to the ESP32 itself.

### 4. Upload the Firmware

1. Connect the ESP32-S3 to your computer.
2. Select the appropriate ESP32-S3 board in Arduino IDE.
3. Select the correct COM port.
4. Upload the firmware.
5. Open Serial Monitor to inspect connection and communication messages.

**Network requirement:** The laptop running Flask and the ESP32 must be connected to the same Wi-Fi network. Allow Python/Flask through the Windows Firewall if required.

---

## Backend API

The Flask backend exposes REST endpoints for communication with the dashboard and ESP32.

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/prices` | GET | Retrieve current cryptocurrency prices |
| `/api/display` | GET / POST | Read or update OLED display settings |
| `/api/targets` | GET / POST | Retrieve or update target price configurations |
| `/api/status` | POST | Receive ESP32 device status and telemetry |

---

## Project Structure

```text
crypto-tracker/
│
├── app.py
│
├── requirements.txt
│
├── README.md
│
├── data/
│   ├── targets.json
│   └── history.json
│
├── esp32/
│   └── Crypto_tracker/
│       └── Crypto_tracker.ino
│
├── static/
│   ├── css/
│   ├── js/
│   └── assets/
│
└── templates/
    └── index.html
```

The exact contents of the static and template directories may vary with project updates.

---

## Testing

The following checks can be used to verify the system:

| Test | Expected Result |
|---|---|
| Start Flask server | Dashboard loads successfully |
| Fetch cryptocurrency prices | Price cards update |
| Open historical charts | Interactive charts render |
| Configure a target price | Target configuration is saved |
| Reach a configured target | Backend marks the alert as triggered |
| Connect ESP32 | Device communicates with Flask |
| Change display mode | OLED follows dashboard settings |
| Trigger a target alert | Buzzer produces an audible notification |
| Check device status | ESP32 telemetry appears on dashboard |

---

## Troubleshooting

**Dashboard does not load**
- Verify that Flask is running.
- Check the terminal for Python errors.
- Confirm that port 5000 is available.

**ESP32 cannot connect to Flask**
- Verify that both devices use the same Wi-Fi network.
- Check the laptop's current IPv4 address.
- Verify the API URLs in the firmware.
- Check Windows Firewall permissions.

**OLED does not display information**
- Check SDA and SCL connections.
- Verify the I2C address (default: `0x3C`).
- Check the OLED library installation.

**Buzzer does not work**
- Verify the GPIO 4 connection.
- Check that the component is a passive buzzer.
- Confirm that the firmware is configured to generate the buzzer tone.

**Charts do not appear**
- Check the browser console for JavaScript errors.
- Verify that Plotly.js loads correctly.
- Confirm that historical data is available.

---

## Security Notes

- Never publish Wi-Fi passwords, private API keys, or personal credentials.
- Keep local configuration files separate from public example files.
- Do not expose a development Flask server directly to the public internet.
- Use appropriate production deployment and security configurations before public hosting.

---

## Disclaimer

This project is intended for educational, engineering, and personal cryptocurrency monitoring purposes. It does not provide financial advice, trading recommendations, or investment guarantees.

Cryptocurrency prices are subject to market fluctuations, and data availability depends on the external market data provider.

---

## Author

**Ankita Mandal**
---

*Built with Python, Flask, ESP32, and a passion for combining software development with embedded systems.*
