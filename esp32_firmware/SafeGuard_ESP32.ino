/*
 * =====================================================
 * SafeGuard ESP32 Firmware
 * Women Safety System - BLE + GSM + GPS
 * =====================================================
 * Hardware:
 *   - ESP32 DevKit V1
 *   - SIM800L (UART2: RX=16, TX=17)
 *   - NEO-6M GPS (UART1: RX=4, TX=5)
 *   - Push Button (GPIO 2, INPUT_PULLUP)
 * 
 * BLE: Sends JSON SOS to connected Android app
 * GSM: Sends SMS + makes call on button press
 * =====================================================
 */

#include <Arduino.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#include <HardwareSerial.h>
#include <TinyGPS++.h>

// PIN CONFIGURATION
#define BUTTON_PIN        2    // SOS push button (active LOW)
#define LED_PIN           13   // Onboard LED (status indicator)
#define SIM800L_RX        16   // ESP32 RX <- SIM800L TX
#define SIM800L_TX        17   // ESP32 TX -> SIM800L RX
#define GPS_RX            4    // ESP32 RX <- GPS TX
#define GPS_TX            5    // ESP32 TX -> GPS RX

// BLE CONFIGURATION
// MUST MATCH app's BLEService.js exactly
#define BLE_DEVICE_NAME           "SafeGuard"
#define BLE_SERVICE_UUID          "12345678-1234-5678-1234-56789abcdef0"
#define BLE_CHARACTERISTIC_UUID   "12345678-1234-5678-1234-56789abcdef1"

// GSM CONFIGURATION
// Emergency contacts - update these!
const char* EMERGENCY_CONTACTS[] = {
  "+910000000000",   // Contact 1
  "+910000000001",   // Contact 2
};
const int NUM_CONTACTS = 2;

// GPS CONFIGURATION
#define GPS_TIMEOUT_MS     8000   // Max wait for GPS fix
#define DEBOUNCE_MS        500    // Button debounce

// GLOBALS
HardwareSerial sim800l(2);    // UART2 for SIM800L
HardwareSerial gpsSerial(1);  // UART1 for GPS
TinyGPSPlus gps;

BLEServer*         pServer         = nullptr;
BLECharacteristic* pCharacteristic = nullptr;
bool               deviceConnected = false;
bool               oldDeviceConnected = false;

float gpsLat = 0.0;
float gpsLng = 0.0;
bool  gpsValid = false;

unsigned long lastButtonTime = 0;
bool          buttonPressed  = false;

// BLE SERVER CALLBACKS
class ServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer* pServer) {
    deviceConnected = true;
    Serial.println("[BLE] Device connected");
    digitalWrite(LED_PIN, HIGH);
  }
  void onDisconnect(BLEServer* pServer) {
    deviceConnected = false;
    Serial.println("[BLE] Device disconnected");
    digitalWrite(LED_PIN, LOW);
  }
};

// SETUP
void setup() {
  Serial.begin(115200);
  Serial.println("\n[SafeGuard] Booting...");

  // GPIO setup
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, LOW);

  // UART for SIM800L
  sim800l.begin(9600, SERIAL_8N1, SIM800L_RX, SIM800L_TX);
  delay(1000);
  Serial.println("[SIM800L] Initialized");

  // UART for GPS
  gpsSerial.begin(9600, SERIAL_8N1, GPS_RX, GPS_TX);
  Serial.println("[GPS] Initialized");

  // BLE setup
  setupBLE();

  // SIM800L init
  setupSIM800L();

  Serial.println("[SafeGuard] Ready. Waiting for button press...");
}

// BLE SETUP
void setupBLE() {
  BLEDevice::init(BLE_DEVICE_NAME);
  pServer = BLEDevice::createServer();
  pServer->setCallbacks(new ServerCallbacks());

  BLEService* pService = pServer->createService(BLE_SERVICE_UUID);

  pCharacteristic = pService->createCharacteristic(
    BLE_CHARACTERISTIC_UUID,
    BLECharacteristic::PROPERTY_READ   |
    BLECharacteristic::PROPERTY_NOTIFY |
    BLECharacteristic::PROPERTY_WRITE
  );
  pCharacteristic->addDescriptor(new BLE2902());

  pService->start();

  BLEAdvertising* pAdvertising = BLEDevice::getAdvertising();
  pAdvertising->addServiceUUID(BLE_SERVICE_UUID);
  pAdvertising->setScanResponse(true);
  pAdvertising->setMinPreferred(0x06);
  BLEDevice::startAdvertising();

  Serial.println("[BLE] Advertising as: " + String(BLE_DEVICE_NAME));
}

// SIM800L INIT
void setupSIM800L() {
  Serial.println("[SIM800L] Initializing...");
  sendATCommand("AT", 1000);
  sendATCommand("ATE0", 500);        // Echo off
  sendATCommand("AT+CMGF=1", 500);   // SMS text mode
  sendATCommand("AT+CSQ", 1000);     // Signal quality
  sendATCommand("AT+CREG?", 1000);   // Network registration
  Serial.println("[SIM800L] Ready");
}

// MAIN LOOP
void loop() {
  // Read GPS data continuously
  readGPS();

  // Check button press (debounced)
  bool buttonState = (digitalRead(BUTTON_PIN) == LOW);
  unsigned long now = millis();

  if (buttonState && !buttonPressed && (now - lastButtonTime > DEBOUNCE_MS)) {
    lastButtonTime = now;
    buttonPressed = true;
    Serial.println("[Button] SOS BUTTON PRESSED!");
    triggerSOS();
  }

  if (!buttonState) {
    buttonPressed = false;
  }

  // BLE reconnect handling
  if (!deviceConnected && oldDeviceConnected) {
    delay(500);
    pServer->startAdvertising();
    Serial.println("[BLE] Restarted advertising");
    oldDeviceConnected = deviceConnected;
  }
  if (deviceConnected && !oldDeviceConnected) {
    oldDeviceConnected = deviceConnected;
    // Send heartbeat
    sendBLEHeartbeat();
  }

  // Send BLE heartbeat every 5 seconds
  static unsigned long lastHeartbeat = 0;
  if (deviceConnected && (millis() - lastHeartbeat > 5000)) {
    lastHeartbeat = millis();
    sendBLEHeartbeat();
  }

  delay(10);
}

// TRIGGER SOS
void triggerSOS() {
  Serial.println("[SOS] Triggered! Getting GPS fix...");

  // LED rapid blink
  for (int i = 0; i < 5; i++) {
    digitalWrite(LED_PIN, HIGH); delay(100);
    digitalWrite(LED_PIN, LOW);  delay(100);
  }

  // Get GPS location
  getGPSFix();

  Serial.printf("[SOS] Location: %.6f, %.6f (valid: %s)\n",
    gpsLat, gpsLng, gpsValid ? "YES" : "NO");

  // 1. Send BLE notification to app (primary)
  sendBLEAlert();

  // 2. Send SMS via SIM800L (backup)
  sendSMSAlert();

  // 3. Make phone call via SIM800L
  makeEmergencyCall();

  // LED solid ON
  digitalWrite(LED_PIN, HIGH);
  Serial.println("[SOS] All alerts sent!");
}

// GPS
void readGPS() {
  while (gpsSerial.available() > 0) {
    if (gps.encode(gpsSerial.read())) {
      if (gps.location.isValid()) {
        gpsLat = gps.location.lat();
        gpsLng = gps.location.lng();
        gpsValid = true;
      }
    }
  }
}

void getGPSFix() {
  Serial.println("[GPS] Waiting for fix...");
  unsigned long start = millis();

  while (millis() - start < GPS_TIMEOUT_MS) {
    readGPS();
    if (gpsValid) {
      Serial.printf("[GPS] Fix: %.6f, %.6f\n", gpsLat, gpsLng);
      return;
    }
    delay(100);
  }

  Serial.println("[GPS] Timeout - using last known or 0,0");
  // Will use last known values (or 0,0 if no fix ever)
}

// BLE ALERT
void sendBLEAlert() {
  if (!deviceConnected) {
    Serial.println("[BLE] No app connected - skipping BLE notification");
    return;
  }

  char json[128];
  snprintf(json, sizeof(json),
    "{\"event\":\"SOS\",\"lat\":%.6f,\"lng\":%.6f}",
    gpsLat, gpsLng
  );

  pCharacteristic->setValue((uint8_t*)json, strlen(json));
  pCharacteristic->notify();

  Serial.println("[BLE] Sent: " + String(json));
}

void sendBLEHeartbeat() {
  if (!deviceConnected) return;
  char json[64];
  snprintf(json, sizeof(json),
    "{\"event\":\"HEARTBEAT\",\"lat\":%.6f,\"lng\":%.6f}",
    gpsLat, gpsLng
  );
  pCharacteristic->setValue((uint8_t*)json, strlen(json));
  pCharacteristic->notify();
}

// SMS ALERT
void sendSMSAlert() {
  char msg[160];
  snprintf(msg, sizeof(msg),
    "SOS ALERT | LAT:%.4f | LNG:%.4f",
    gpsLat, gpsLng
  );

  for (int i = 0; i < NUM_CONTACTS; i++) {
    Serial.printf("[SMS] Sending to %s\n", EMERGENCY_CONTACTS[i]);
    sendSMS(EMERGENCY_CONTACTS[i], msg);
    delay(3000);
  }
}

void sendSMS(const char* number, const char* message) {
  sim800l.print("AT+CMGS=\"");
  sim800l.print(number);
  sim800l.println("\"");
  delay(1000);

  String resp = sim800l.readString();
  if (resp.indexOf('>') >= 0) {
    sim800l.print(message);
    sim800l.write(26);  // Ctrl+Z to send
    delay(5000);
    Serial.println("[SMS] Sent: " + String(message));
  } else {
    Serial.println("[SMS] Failed to send - no prompt received");
  }
}

// PHONE CALL
void makeEmergencyCall() {
  for (int i = 0; i < NUM_CONTACTS; i++) {
    Serial.printf("[CALL] Calling %s\n", EMERGENCY_CONTACTS[i]);

    sim800l.print("ATD");
    sim800l.print(EMERGENCY_CONTACTS[i]);
    sim800l.println(";");

    delay(20000);  // Ring for 20 seconds

    // Hang up
    sim800l.println("ATH");
    delay(3000);

    Serial.println("[CALL] Call ended");
    delay(2000);
  }
}

// AT COMMAND HELPER
String sendATCommand(const char* cmd, unsigned long timeout) {
  sim800l.println(cmd);
  String response = "";
  unsigned long start = millis();

  while (millis() - start < timeout) {
    while (sim800l.available()) {
      response += (char)sim800l.read();
    }
  }

  Serial.println("[AT] " + String(cmd) + " -> " + response);
  return response;
}
