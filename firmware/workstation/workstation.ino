#include <Arduino.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include <algorithm>
#include <atomic>
#include <math.h>

#if __has_include("secrets.h")
#include "secrets.h"
#else
#include "secrets.example.h"
#endif

#if !CONFIG_IDF_TARGET_ESP32
#error "Valitse alkuperäinen ESP32 Dev Module."
#endif

// DHT on valinnainen. Aseta esimerkiksi 26 ja asenna DHT sensor library.
#define DHT_PIN -1
#if DHT_PIN >= 0
#include <DHT.h>
DHT environmentSensor(DHT_PIN, DHT22);
#endif

constexpr uint8_t DESK_TOUCH_PIN = 27;
constexpr uint8_t MOUSE_TOUCH_PIN = 33;
constexpr uint8_t REMOTE_LED_PIN = 16;
constexpr uint32_t SAMPLE_MS = 1000;
constexpr uint32_t SEND_MS = 20000;
constexpr uint32_t ARRIVAL_MS = 10000;
constexpr uint32_t FALLBACK_MS = 5 * 60 * 1000;
constexpr size_t CALIBRATION_SAMPLES = 10;
constexpr size_t AVERAGE_SAMPLES = 120;
constexpr float CALM_PERCENT = 3.0f;
constexpr size_t BASELINE_CALM_SAMPLES = 10;
constexpr float BASELINE_ALPHA = 1.0f / AVERAGE_SAMPLES;

float deskBaseline = 0;
float mouseBaseline = 0;
bool present = false;
bool hasConfirmedArrival = false;
size_t consecutiveCalmSamples = 0;
std::atomic<bool> reportedPresence{false};
uint32_t strongSince = 0;
uint32_t lastStrong = 0;
float deskHistory[AVERAGE_SAMPLES]{};
float handHistory[AVERAGE_SAMPLES]{};
float deskSum = 0;
float handSum = 0;
size_t historyIndex = 0;
size_t historySize = 0;

uint16_t medianTouch(uint8_t pin) {
  uint16_t samples[5];
  for (auto &sample : samples) {
    sample = touchRead(pin);
    delay(5);
  }
  std::sort(samples, samples + 5);
  return samples[2];
}

void calibrate() {
  Serial.println("Perustason mittaus käynnissä. Pysy poissa työpisteeltä.");
  do {
    deskBaseline = mouseBaseline = 0;
    for (size_t sample = 0; sample < CALIBRATION_SAMPLES; sample++) {
      const uint32_t starts = millis();
      deskBaseline += medianTouch(DESK_TOUCH_PIN);
      mouseBaseline += medianTouch(MOUSE_TOUCH_PIN);
      const uint32_t elapsed = millis() - starts;
      if (elapsed < SAMPLE_MS) delay(SAMPLE_MS - elapsed);
    }
    deskBaseline /= CALIBRATION_SAMPLES;
    mouseBaseline /= CALIBRATION_SAMPLES;
    if (deskBaseline == 0 || mouseBaseline == 0) Serial.println("Nollalukema. Tarkista kytkentä.");
  } while (deskBaseline == 0 || mouseBaseline == 0);
  Serial.println("Työpisteanturi valmis.");
}

void updatePresence() {
  const uint16_t deskRaw = medianTouch(DESK_TOUCH_PIN);
  const uint16_t mouseRaw = medianTouch(MOUSE_TOUCH_PIN);
  const float desk = 100 * (deskBaseline - deskRaw) / deskBaseline;
  const float mouse = 100 * (mouseBaseline - mouseRaw) / mouseBaseline;
  const float hand = mouse - desk;
  const uint32_t now = millis();
  const float deskDeviation = fabsf(desk);
  const float handDeviation = fabsf(hand);

  deskSum += deskDeviation - deskHistory[historyIndex];
  handSum += handDeviation - handHistory[historyIndex];
  deskHistory[historyIndex] = deskDeviation;
  handHistory[historyIndex] = handDeviation;
  historyIndex = (historyIndex + 1) % AVERAGE_SAMPLES;
  if (historySize < AVERAGE_SAMPLES) historySize++;

  const bool calmSample = deskRaw != 0 && mouseRaw != 0 &&
    deskDeviation < CALM_PERCENT && handDeviation < CALM_PERCENT;
  if (!calmSample) {
    consecutiveCalmSamples = 0;
  } else if (consecutiveCalmSamples < BASELINE_CALM_SAMPLES) {
    consecutiveCalmSamples++;
  }

  const bool strong = desk > 10 || hand > 10;
  if (strong) {
    if (strongSince == 0) strongSince = now;
    lastStrong = now;
    if (now - strongSince >= ARRIVAL_MS) {
      present = true;
      hasConfirmedArrival = true;
    }
  } else {
    strongSince = 0;
    const bool calm = historySize == AVERAGE_SAMPLES &&
      deskSum < CALM_PERCENT * AVERAGE_SAMPLES && handSum < CALM_PERCENT * AVERAGE_SAMPLES;
    if (calm || now - lastStrong >= FALLBACK_MS) present = false;
    if (hasConfirmedArrival && calm && consecutiveCalmSamples == BASELINE_CALM_SAMPLES) {
      deskBaseline += BASELINE_ALPHA * (deskRaw - deskBaseline);
      mouseBaseline += BASELINE_ALPHA * (mouseRaw - mouseBaseline);
    }
  }
  reportedPresence.store(present);
}

void networkTask(void *) {
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  for (;;) {
    if (WiFi.status() == WL_CONNECTED) {
      WiFiClient client;
      HTTPClient request;
      request.setConnectTimeout(2500);
      request.setTimeout(3000);
      if (request.begin(client, DEVICE_URL)) {
        request.addHeader("Content-Type", "application/json");
        request.addHeader("X-API-Key", DEVICE_KEY);
        String payload = String("{\"present\":") + (reportedPresence.load() ? "true" : "false") +
          ",\"output\":" + (digitalRead(REMOTE_LED_PIN) ? "true" : "false");
#if DHT_PIN >= 0
        const float temperature = environmentSensor.readTemperature();
        const float humidity = environmentSensor.readHumidity();
        if (isfinite(temperature) && temperature >= -55 && temperature <= 125) {
          payload += ",\"temperature\":" + String(temperature, 1);
        }
        if (isfinite(humidity) && humidity >= 0 && humidity <= 100) {
          payload += ",\"humidity\":" + String(humidity, 1);
        }
#endif
        payload += "}";
        const int status = request.POST(payload);
        if (status == HTTP_CODE_OK) {
          const String response = request.getString();
          if (response == "1") digitalWrite(REMOTE_LED_PIN, HIGH);
          if (response == "0") digitalWrite(REMOTE_LED_PIN, LOW);
        } else {
          Serial.printf("Mittauksen lähetys epäonnistui: %d\n", status);
        }
        request.end();
      }
    }
    vTaskDelay(pdMS_TO_TICKS(SEND_MS));
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(REMOTE_LED_PIN, OUTPUT);
  digitalWrite(REMOTE_LED_PIN, LOW);
#if DHT_PIN >= 0
  environmentSensor.begin();
#endif
  calibrate();
  if (WIFI_SSID[0] && DEVICE_KEY[0]) {
    xTaskCreate(networkTask, "dashboard", 8192, nullptr, 1, nullptr);
  } else {
    Serial.println("Lisää WLAN ja laiteavain secrets.h-tiedostoon.");
  }
}

void loop() {
  const uint32_t start = millis();
  updatePresence();
  const uint32_t elapsed = millis() - start;
  if (elapsed < SAMPLE_MS) delay(SAMPLE_MS - elapsed);
}
