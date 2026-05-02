import { BleManager, State } from 'react-native-ble-plx';
import { Platform } from 'react-native';
import { Buffer } from 'buffer';

// --- ESP32 BLE Configuration ------------------------------------------------
// These UUIDs must match your ESP32 Arduino sketch exactly
export const BLE_CONFIG = {
  DEVICE_NAME: 'SafeGuard',           // Must match ESP32 BLE advertised name
  SERVICE_UUID: '12345678-1234-5678-1234-56789abcdef0',
  CHARACTERISTIC_UUID: '12345678-1234-5678-1234-56789abcdef1',
  SCAN_TIMEOUT_MS: 15000,
  RECONNECT_INTERVAL_MS: 5000,
  MAX_RECONNECT_ATTEMPTS: 10,
};

class BLEServiceClass {
  constructor() {
    this.manager = null;
    this.device = null;
    this.subscription = null;
    this.scanSubscription = null;
    this.stateSubscription = null;
    this.scanTimeout = null;
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.onSOSCallback = null;
    this.dispatchFn = null;
    this.isInitialized = false;
    this.isDestroyed = false;
  }

  async initialize(dispatch, onSOSCallback) {
    this.dispatchFn = dispatch;
    this.onSOSCallback = onSOSCallback;
    this.isDestroyed = false;

    if (this.isInitialized && this.manager) {
      return;
    }

    try {
      this.manager = new BleManager();
      this.isInitialized = true;
      this._monitorBleState();
    } catch (err) {
      this.isInitialized = false;
      console.error('[BLE] Failed to initialize BleManager:', err);
    }
  }

  _monitorBleState() {
    if (!this.manager) return;

    this.stateSubscription?.remove?.();
    this.stateSubscription = this.manager.onStateChange((state) => {
      console.log('[BLE] State changed:', state);
      if (state === State.PoweredOn) {
        this._startScan();
      } else {
        this.dispatchFn?.({ type: 'SET_BLE_SCANNING', payload: false });
        this._updateConnectionStatus(false);
      }
    }, true);
  }

  _startScan() {
    if (this.isDestroyed) return;
    if (!this.manager) {
      console.log('[BLE] Scan skipped: manager not ready');
      return;
    }
    if (this.device) {
      console.log('[BLE] Scan skipped: device already connected');
      return;
    }
    this.manager.stopDeviceScan();
    if (this.scanSubscription) this.scanSubscription = null;

    console.log('[BLE] Starting scan for:', BLE_CONFIG.DEVICE_NAME);
    this.dispatchFn?.({ type: 'SET_BLE_SCANNING', payload: true });

    this.manager.startDeviceScan(
      null, // scan all services
      { allowDuplicates: false },
      (error, device) => {
        if (error) {
          if (
            error.errorCode === 102 ||
            error.errorCode === 600 ||
            error.reason === 'Cannot start scanning operation' ||
            error.message?.includes('Cannot start scanning operation') ||
            error.reason === 'BluetoothLE is powered off' ||
            error.message?.includes('powered off')
          ) {
            console.log('[BLE] Scan skipped or Bluetooth unavailable');
          } else {
            console.error('[BLE] Scan error:', error);
          }
          this.dispatchFn?.({ type: 'SET_BLE_SCANNING', payload: false });
          this._scheduleReconnect();
          return;
        }

        if (device && device.name === BLE_CONFIG.DEVICE_NAME) {
          console.log('[BLE] Found device:', device.name, device.id);
          this.manager.stopDeviceScan();
          this.dispatchFn?.({ type: 'SET_BLE_SCANNING', payload: false });
          this._connectToDevice(device);
        }
      }
    );

    // Stop scan after timeout
    clearTimeout(this.scanTimeout);
    this.scanTimeout = setTimeout(() => {
      this.manager?.stopDeviceScan();
      this.dispatchFn?.({ type: 'SET_BLE_SCANNING', payload: false });
      if (!this.device) {
        console.log('[BLE] Scan timeout, no device found');
        this._scheduleReconnect();
      }
    }, BLE_CONFIG.SCAN_TIMEOUT_MS);
  }

  async _connectToDevice(device) {
    try {
      console.log('[BLE] Connecting to:', device.id);
      const connected = await device.connect({ requestMTU: 256 });
      const discovered = await connected.discoverAllServicesAndCharacteristics();

      this.device = discovered;
      this.reconnectAttempts = 0;

      this._updateConnectionStatus(true, discovered.name);
      console.log('[BLE] Connected and discovered services');

      // Monitor disconnection
      this.device.onDisconnected((error, disconnectedDevice) => {
        console.log('[BLE] Device disconnected');
        this._updateConnectionStatus(false);
        this.device = null;
        if (this.subscription) {
          this.subscription.remove();
          this.subscription = null;
        }
        this._scheduleReconnect();
      });

      // Start monitoring the SOS characteristic
      this._monitorCharacteristic();
    } catch (err) {
      console.error('[BLE] Connection failed:', err);
      this._updateConnectionStatus(false);
      this._scheduleReconnect();
    }
  }

  _monitorCharacteristic() {
    if (!this.device) return;

    try {
      this.subscription = this.device.monitorCharacteristicForService(
        BLE_CONFIG.SERVICE_UUID,
        BLE_CONFIG.CHARACTERISTIC_UUID,
        (error, characteristic) => {
          if (error) {
            if (
              error.errorCode === 201 ||
              error.reason?.includes?.('was disconnected') ||
              error.message?.includes?.('was disconnected')
            ) {
              console.log('[BLE] Characteristic monitor ended after disconnect');
            } else {
              console.error('[BLE] Characteristic error:', error);
            }
            return;
          }

          if (characteristic?.value) {
            this._handleCharacteristicData(characteristic.value);
          }
        }
      );
      console.log('[BLE] Monitoring characteristic for SOS events');
    } catch (err) {
      console.error('[BLE] Failed to monitor characteristic:', err);
    }
  }

  _handleCharacteristicData(base64Value) {
    try {
      const raw = Buffer.from(base64Value, 'base64').toString('utf-8');
      console.log('[BLE] Received data:', raw);

      const parsed = JSON.parse(raw);
      // Expected: { "event": "SOS", "lat": 12.9716, "lng": 77.5946 }

      if (parsed.event === 'SOS' && parsed.lat !== undefined && parsed.lng !== undefined) {
        console.log('[BLE] SOS EVENT RECEIVED! Lat:', parsed.lat, 'Lng:', parsed.lng);
        this.onSOSCallback?.({
          lat: parseFloat(parsed.lat),
          lng: parseFloat(parsed.lng),
          event: parsed.event,
          rawData: raw,
        });
      } else if (parsed.event === 'HEARTBEAT') {
        // ESP32 heartbeat - update connection status
        this._updateConnectionStatus(true, this.device?.name);
      }
    } catch (err) {
      console.error('[BLE] Failed to parse characteristic data:', err);
    }
  }

  _scheduleReconnect() {
    if (this.isDestroyed) return;
    if (this.reconnectAttempts >= BLE_CONFIG.MAX_RECONNECT_ATTEMPTS) {
      console.log('[BLE] Max reconnect attempts reached');
      return;
    }

    clearTimeout(this.reconnectTimer);
    this.reconnectAttempts++;
    const delay = BLE_CONFIG.RECONNECT_INTERVAL_MS * Math.min(this.reconnectAttempts, 3);

    console.log(`[BLE] Reconnect attempt ${this.reconnectAttempts} in ${delay}ms`);
    this.reconnectTimer = setTimeout(() => {
      this._startScan();
    }, delay);
  }

  _updateConnectionStatus(connected, name = null) {
    this.dispatchFn?.({ type: 'SET_BLE_CONNECTED', payload: connected });
    if (name) this.dispatchFn?.({ type: 'SET_BLE_DEVICE_NAME', payload: name });
  }

  async reconnectIfNeeded(dispatch) {
    if (this.device) return;
    this.dispatchFn = dispatch;
    this.reconnectAttempts = 0;
    if (!this.manager || !this.isInitialized) {
      await this.initialize(dispatch, this.onSOSCallback);
    }
    this._startScan();
  }

  async disconnect() {
    try {
      if (this.device) {
        await this.device.cancelConnection();
        this.device = null;
      }
      if (this.subscription) {
        this.subscription.remove();
        this.subscription = null;
      }
      this._updateConnectionStatus(false);
    } catch (err) {
      console.error('[BLE] Disconnect error:', err);
    }
  }

  startManualScan() {
    this.reconnectAttempts = 0;
    this._startScan();
  }

  destroy() {
    this.isDestroyed = true;
    clearTimeout(this.reconnectTimer);
    clearTimeout(this.scanTimeout);
    if (this.subscription) {
      this.subscription.remove();
      this.subscription = null;
    }
    if (this.stateSubscription) {
      this.stateSubscription.remove();
      this.stateSubscription = null;
    }
    try {
      this.manager?.stopDeviceScan();
      this.manager?.destroy();
    } catch (e) {}
    this.manager = null;
    this.device = null;
    this.isInitialized = false;
  }
}

export const BLEService = new BLEServiceClass();
