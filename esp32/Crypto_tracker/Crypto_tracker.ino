#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

// OLED configuration
#define SCREEN_WIDTH 128
#define SCREEN_HEIGHT 64
Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, -1);

// Passive buzzer
#define BUZZER_PIN 4

// Wi-Fi credentials
const char* ssid = "YOUR_WIFI_NAME";
const char* password = "YOUR_WIFI_PASSWORD";

// Flask dashboard API URLs
const char* priceURL   = "http://YOUR_LAPTOP_IP:5000/api/prices";
const char* displayURL = "http://YOUR_LAPTOP_IP:5000/api/display";
const char* targetsURL = "http://YOUR_LAPTOP_IP:5000/api/targets";
const char* statusURL  = "http://YOUR_LAPTOP_IP:5000/api/status";

// Live cryptocurrency prices
float btcPrice = 0;
float ethPrice = 0;
float solPrice = 0;

// Dashboard display controls
bool manualMode = false;
String selectedCoin = "";

// OLED display state
String displayedCoin = "";
float displayedPrice = -1;
int autoRotationIndex = 0;

// Target alert state received from Flask
bool btcTargetReached = false;
bool ethTargetReached = false;
bool solTargetReached = false;
bool targetsLoaded = false;

// Hardware status
bool buzzerAlertActive = false;
String lastAlertCoin = "";

// Timers
unsigned long lastPriceFetch = 0;
unsigned long lastDisplayCheck = 0;
unsigned long lastTargetsFetch = 0;
unsigned long lastStatusReport = 0;
unsigned long lastCoinSwitch = 0;

// Function declarations
void connectWiFi();
void fetchPrices();
void fetchTargets();
void handleDisplayLogic();
void reportStatus(bool force = false);
void showCoin(String name, float price);

void setup() {
  Serial.begin(115200);

  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, LOW);

  Wire.begin(8, 9);

  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    Serial.println("OLED not found!");
    while (true) {
      delay(100);
    }
  }

  connectWiFi();

  fetchPrices();
  fetchTargets();
  reportStatus(true);
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Wi-Fi disconnected. Reconnecting...");
    display.clearDisplay();
    display.setTextSize(1);
    display.setTextColor(SSD1306_WHITE);
    display.setCursor(0, 20);
    display.println("Wi-Fi disconnected");
    display.display();

    connectWiFi();
    return;
  }

  fetchPrices();
  fetchTargets();
  handleDisplayLogic();
  reportStatus();
}

void connectWiFi() {
  WiFi.begin(ssid, password);

  display.clearDisplay();
  display.setTextSize(2);
  display.setTextColor(SSD1306_WHITE);
  display.setCursor(0, 0);
  display.println("Connecting");
  display.display();

  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }

  Serial.println("\nWi-Fi connected.");

  display.clearDisplay();
  display.setTextSize(1);
  display.setCursor(0, 20);
  display.println("Dashboard connected");
  display.display();
  delay(1000);
}

void fetchPrices() {
  // Fetch prices every 30 seconds
  if (lastPriceFetch != 0 && millis() - lastPriceFetch < 30000) {
    return;
  }
  lastPriceFetch = millis();

  HTTPClient http;
  http.begin(priceURL);
  http.addHeader("X-Device-Type", "esp32");

  int httpCode = http.GET();

  if (httpCode == 200) {
    String payload = http.getString();
    JsonDocument doc;

    if (deserializeJson(doc, payload) == DeserializationError::Ok) {
      btcPrice = doc["bitcoin"]["usd"] | 0.0;
      ethPrice = doc["ethereum"]["usd"] | 0.0;
      solPrice = doc["solana"]["usd"] | 0.0;

      Serial.println("Prices updated.");
      // Long beep when prices refresh successfully
      tone(BUZZER_PIN, 2200, 600);
    } else {
      Serial.println("Could not read price JSON.");
    }
  } else {
    Serial.printf("Price API error: %d\n", httpCode);
  }

  http.end();
}

void fetchTargets() {
  // Ask Flask for target-alert status every 5 seconds.
  // Flask performs the Above/Below price comparison.
  if (lastTargetsFetch != 0 && millis() - lastTargetsFetch < 5000) {
    return;
  }
  lastTargetsFetch = millis();

  HTTPClient http;
  http.begin(targetsURL);
  http.addHeader("X-Device-Type", "esp32");

  int httpCode = http.GET();

  if (httpCode == 200) {
    String payload = http.getString();
    JsonDocument doc;

    if (deserializeJson(doc, payload) == DeserializationError::Ok) {
      bool btcNow = doc["bitcoin"]["triggered"] | false;
      bool ethNow = doc["ethereum"]["triggered"] | false;
      bool solNow = doc["solana"]["triggered"] | false;

      // On the first response, synchronize state without a startup beep.
      if (targetsLoaded) {
        String newlyTriggered = "";

        if (btcNow && !btcTargetReached) newlyTriggered += "BTC ";
        if (ethNow && !ethTargetReached) newlyTriggered += "ETH ";
        if (solNow && !solTargetReached) newlyTriggered += "SOL ";

        // Beep once when a target changes from not-reached to reached.
        if (newlyTriggered.length() > 0) {
          newlyTriggered.trim();
          lastAlertCoin = newlyTriggered;
          Serial.println("Target reached: " + newlyTriggered);
          tone(BUZZER_PIN, 2800, 1500);
        }
      } else {
        targetsLoaded = true;
      }

      btcTargetReached = btcNow;
      ethTargetReached = ethNow;
      solTargetReached = solNow;

      buzzerAlertActive = btcNow || ethNow || solNow;
    } else {
      Serial.println("Could not read target JSON.");
    }
  } else {
    Serial.printf("Target API error: %d\n", httpCode);
  }

  http.end();
}

void handleDisplayLogic() {
  // Read dashboard display selection every 2 seconds.
  if (lastDisplayCheck == 0 || millis() - lastDisplayCheck >= 2000) {
    lastDisplayCheck = millis();

    HTTPClient http;
    http.begin(displayURL);
    http.addHeader("X-Device-Type", "esp32");

    int httpCode = http.GET();

    if (httpCode == 200) {
      String payload = http.getString();
      JsonDocument doc;

      if (deserializeJson(doc, payload) == DeserializationError::Ok) {
        manualMode = (String(doc["mode"] | "auto") == "manual");
        selectedCoin = doc["coin"].isNull()
                         ? ""
                         : doc["coin"].as<String>();
      }
    }

    http.end();
  }

  String targetCoin = "";
  float targetPrice = 0;

  if (manualMode) {
    if (selectedCoin == "bitcoin") {
      targetCoin = "BTC";
      targetPrice = btcPrice;
    } else if (selectedCoin == "ethereum") {
      targetCoin = "ETH";
      targetPrice = ethPrice;
    } else if (selectedCoin == "solana") {
      targetCoin = "SOL";
      targetPrice = solPrice;
    }
  } else {
    // Automatically switch coin every 3 seconds.
    if (lastCoinSwitch == 0 || millis() - lastCoinSwitch >= 3000) {
      lastCoinSwitch = millis();
      autoRotationIndex = (autoRotationIndex + 1) % 3;
    }

    if (autoRotationIndex == 0) {
      targetCoin = "BTC";
      targetPrice = btcPrice;
    } else if (autoRotationIndex == 1) {
      targetCoin = "ETH";
      targetPrice = ethPrice;
    } else {
      targetCoin = "SOL";
      targetPrice = solPrice;
    }
  }

  // Refresh OLED when the coin or its price changes.
  if (displayedCoin != targetCoin || displayedPrice != targetPrice) {
    bool coinChanged = (displayedCoin != targetCoin);

    showCoin(targetCoin, targetPrice);

    // Short beep only when switching to another coin.
    if (coinChanged && targetCoin.length() > 0) {
      tone(BUZZER_PIN, 1500, 120);
    }

    displayedCoin = targetCoin;
    displayedPrice = targetPrice;
  }
}

void reportStatus(bool force) {
  // Send hardware status to Flask every 5 seconds.
  if (!force && lastStatusReport != 0 &&
      millis() - lastStatusReport < 5000) {
    return;
  }
  lastStatusReport = millis();

  HTTPClient http;
  http.begin(statusURL);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Type", "esp32");

  JsonDocument doc;
  doc["displayedCoin"] = displayedCoin;
  doc["displayMode"] = manualMode ? "manual" : "auto";
  doc["buzzerActive"] = buzzerAlertActive;

  // Send the alert name once, so Flask can record when it happened.
  if (lastAlertCoin.length() > 0) {
    doc["alertCoin"] = lastAlertCoin;
  }

  String body;
  serializeJson(doc, body);

  int httpCode = http.POST(body);
  if (httpCode == 200 && lastAlertCoin.length() > 0) {
    lastAlertCoin = "";
  }

  http.end();
}

void showCoin(String name, float price) {
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);

  display.setTextSize(1);
  display.setCursor(0, 0);
  display.println("Anki's Crypto Tracker");
  display.drawLine(0, 11, 127, 11, SSD1306_WHITE);

  display.setTextSize(2);
  display.setCursor(0, 20);
  display.println(name);

  display.setCursor(0, 45);
  display.print("$");

  if (price > 0) {
    display.println(price, 2);
  } else {
    display.println("Loading...");
  }

  display.display();
}
