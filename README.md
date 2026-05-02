<<<<<<< HEAD
# SafeGuard — Women Safety System
## Complete Setup Guide

---

## 📁 Project Structure

```
SafeGuard/
|-- App.js                          <- Root app entry
|-- index.js                        <- Expo entry
|-- app.json                        <- Expo config + permissions
|-- package.json                    <- All dependencies
|-- babel.config.js
|-- src/
|   |-- store/
|   |   |-- AppContext.js           <- Global state management
|   |-- navigation/
|   |   |-- AppNavigator.js         <- Tab + Stack navigator
|   |-- screens/
|   |   |-- HomeScreen.js           <- Dashboard + SOS button
|   |   |-- EmergencyScreen.js      <- Full red alert UI
|   |   |-- MapScreen.js            <- OpenStreetMap display
|   |   |-- ContactsScreen.js       <- Emergency contacts CRUD
|   |   |-- HistoryScreen.js        <- Alert event log
|   |   |-- SettingsScreen.js       <- BLE/SMS config + tests
|   |-- services/
|       |-- BLEService.js           <- ESP32 BLE connection
|       |-- SMSService.js           <- SIM800L SMS parsing
|       |-- NotificationService.js  <- Push notifications
|       |-- PermissionsService.js   <- Android permissions
|-- esp32_firmware/
    |-- SafeGuard_ESP32.ino         <- Arduino sketch for ESP32
```

---

## 🔧 STEP 1: ESP32 Firmware Setup

### Arduino IDE Libraries Required
Install via Library Manager:
- `TinyGPS++` by Mikal Hart
- `ESP32 BLE Arduino` (built-in with ESP32 board package)

### Board Setup
1. File -> Preferences -> Additional Board URLs:
   ```
   https://raw.githubusercontent.com/espressif/arduino-esp32/gh-pages/package_esp32_index.json
   ```
2. Tools -> Board -> ESP32 Arduino -> **ESP32 Dev Module**
3. Tools -> Upload Speed: `115200`
4. Tools -> Flash Frequency: `80MHz`

### Wiring
```
ESP32               SIM800L
GPIO 16 (RX) ---- TX
GPIO 17 (TX) ---- RX
GND          ---- GND
             ---- 3.7-4.2V (separate LiPo recommended)

ESP32               NEO-6M GPS
GPIO 4 (RX)  ---- TX
GPIO 5 (TX)  ---- RX
GND          ---- GND
3.3V         ---- VCC

ESP32               Push Button
GPIO 2       ---- One leg of button
GND          ---- Other leg (uses INPUT_PULLUP)
```

### Before Flashing
Edit `SafeGuard_ESP32.ino`:
```cpp
// Update emergency contact numbers
const char* EMERGENCY_CONTACTS[] = {
  "+919876543210",   // Your contact 1
  "+919876543211",   // Your contact 2
};
```

### Flash
Upload to ESP32. Open Serial Monitor (115200 baud) to verify:
```
[SafeGuard] Booting...
[SIM800L] Initialized
[GPS] Initialized
[BLE] Advertising as: SafeGuard
[SafeGuard] Ready. Waiting for button press...
```

---

## 📱 STEP 2: React Native App Setup

### Prerequisites
```bash
# Install Node.js 18+, then:
npm install -g expo-cli eas-cli
```

### Install Dependencies
```bash
cd SafeGuard
npm install
```

### For Bare Workflow (required for BLE + SMS):
```bash
npx expo prebuild --platform android
```

### Add Required Assets
Create placeholder images (or use your own):
```bash
mkdir -p assets
# Add these files:
# assets/icon.png          (1024x1024)
# assets/splash.png        (1242x2688)
# assets/adaptive-icon.png (1024x1024)
# assets/notification-icon.png (96x96, white on transparent)
```

### Android Native Permissions
Already configured in `app.json`. After prebuild, verify `android/app/src/main/AndroidManifest.xml` contains:
```xml
<uses-permission android:name="android.permission.BLUETOOTH" />
<uses-permission android:name="android.permission.BLUETOOTH_ADMIN" />
<uses-permission android:name="android.permission.BLUETOOTH_SCAN" />
<uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />
<uses-permission android:name="android.permission.BLUETOOTH_ADVERTISE" />
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
<uses-permission android:name="android.permission.ACCESS_BACKGROUND_LOCATION" />
<uses-permission android:name="android.permission.RECEIVE_SMS" />
<uses-permission android:name="android.permission.READ_SMS" />
```

### Add SMS Receiver (Native Module)
In `android/app/src/main/AndroidManifest.xml`, inside `<application>`:
```xml
<receiver android:name="com.safeguard.app.SmsReceiver"
    android:exported="true"
    android:permission="android.permission.BROADCAST_SMS">
  <intent-filter android:priority="999">
    <action android:name="android.provider.Telephony.SMS_RECEIVED" />
  </intent-filter>
</receiver>
```

---

## 🏗️ STEP 3: Build and Install

### Development Build (for testing on physical device)
```bash
# Connect Android phone via USB, enable Developer Mode + USB Debugging
npx expo run:android
```

### Production APK Build via EAS
```bash
# Login to Expo
eas login

# Configure project (first time)
eas build:configure

# Build APK
eas build --platform android --profile preview
```

EAS build config (`eas.json`):
```json
{
  "build": {
    "preview": {
      "android": {
        "buildType": "apk"
      }
    },
    "production": {
      "android": {
        "buildType": "aab"
      }
    }
  }
}
```

---

## ⚙️ STEP 4: App Configuration

### BLE UUID (MUST match ESP32 firmware)
In `src/services/BLEService.js`:
```javascript
export const BLE_CONFIG = {
  DEVICE_NAME: 'SafeGuard',              // Must match BLE_DEVICE_NAME in .ino
  SERVICE_UUID: '12345678-1234-5678-1234-56789abcdef0',   // Must match BLE_SERVICE_UUID
  CHARACTERISTIC_UUID: '12345678-1234-5678-1234-56789abcdef1', // Must match
};
```

### SMS Format (from SIM800L)
The app parses these SMS formats:
```
SOS ALERT | LAT:12.9716 | LNG:77.5946     <- Primary format
SOS|12.9716|77.5946                        <- Compact format
EMERGENCY LAT=12.9716 LNG=77.5946         <- Alternative
```

---

## 🧪 STEP 5: Testing

### Test BLE Connection
1. Power on ESP32
2. Open app -> Home screen -> check connection status
3. Settings -> "Reconnect / Rescan" to manually scan
4. Serial monitor should show: `[BLE] Device connected`

### Test Button Press (Full Flow)
1. Ensure GPS fix (go outdoors, wait ~30–60 seconds)
2. Press physical button on ESP32
3. Serial monitor shows:
   ```
   [Button] SOS BUTTON PRESSED!
   [GPS] Fix: 12.971600, 77.594600
   [BLE] Sent: {"event":"SOS","lat":12.971600,"lng":77.594600}
   [SMS] Sending to +91XXXXXXXXXX
   [CALL] Calling +91XXXXXXXXXX
   ```
4. App shows Emergency Screen with red alert
5. SMS received on emergency contacts' phones
6. Phone call made to contacts

### Test SMS Parsing (App only)
1. Open Settings tab in app
2. Enter test SMS text: `SOS ALERT | LAT:12.9716 | LNG:77.5946`
3. Tap "Test Parse" -> Emergency screen should open

### Test Manual SOS (App only)
1. Home screen -> tap big SOS button
2. Emergency screen opens immediately

---

## 🔍 Troubleshooting

| Problem | Solution |
|---------|----------|
| BLE not connecting | Ensure device name matches exactly: `SafeGuard` |
| SMS not detected | Check READ_SMS + RECEIVE_SMS permissions in Android Settings |
| GPS always 0,0 | Take device outdoors; NEO-6M needs clear sky view |
| SIM800L not sending | Check UART wiring, baud rate (9600), and SIM card |
| App crashes on BLE | Enable Bluetooth on phone; grant all permissions |
| No Emergency screen | Check app is in foreground or notifications are enabled |

---

## 📊 Data Flow

```
[Button Press]
     |
     ▼
[ESP32 reads GPS]
     |
     |--> [BLE JSON notify] --> [App BLEService] --> [Emergency Screen]
     |
     |--> [SIM800L SMS] --> [SIM800L Call]
                |
                ▼
          [SMS received on
          emergency contacts]
                |
                ▼
          [App SMSService
          parses SMS] --> [Emergency Screen]
```

---

## 🔐 BLE JSON Format

ESP32 sends:
```json
{"event":"SOS","lat":12.971600,"lng":77.594600}
{"event":"HEARTBEAT","lat":12.971600,"lng":77.594600}
```

App handles:
- `"SOS"` -> Triggers Emergency Screen + notification
- `"HEARTBEAT"` -> Updates connection status silently

---

Built with ❤️ for women's safety.
=======
# safeguard
>>>>>>> 10b615798b07e2e60f881b2fa743ad66b82628af
