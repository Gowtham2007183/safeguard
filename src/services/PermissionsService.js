import { Platform, PermissionsAndroid, Alert } from 'react-native';
import * as Location from 'expo-location';

export const PermissionsService = {
  async requestAll() {
    if (Platform.OS !== 'android') return;

    const permissions = [];

    // Location
    const { status: locStatus } = await Location.requestForegroundPermissionsAsync();
    if (locStatus !== 'granted') {
      console.warn('[Permissions] Location not granted');
    }

    // Background location
    const { status: bgLocStatus } = await Location.requestBackgroundPermissionsAsync();
    if (bgLocStatus !== 'granted') {
      console.warn('[Permissions] Background location not granted');
    }

    // Android 12+ Bluetooth permissions
    if (Platform.Version >= 31) {
      permissions.push(
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_ADVERTISE,
      );
    } else {
      permissions.push(
        PermissionsAndroid.PERMISSIONS.BLUETOOTH,
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_ADMIN,
      );
    }

    // SMS permissions
    permissions.push(
      PermissionsAndroid.PERMISSIONS.RECEIVE_SMS,
      PermissionsAndroid.PERMISSIONS.READ_SMS,
    );

    try {
      const results = await PermissionsAndroid.requestMultiple(permissions);
      console.log('[Permissions] Results:', results);

      const denied = Object.entries(results)
        .filter(([, v]) => v !== PermissionsAndroid.RESULTS.GRANTED)
        .map(([k]) => k);

      if (denied.length > 0) {
        console.warn('[Permissions] Denied:', denied);
        Alert.alert(
          'Permissions Required',
          `SafeGuard needs the following permissions for emergency detection:\n\n${denied
            .map(p => p.split('.').pop())
            .join(', ')}\n\nPlease grant these in Settings.`,
          [{ text: 'OK' }]
        );
      }
    } catch (err) {
      console.error('[Permissions] Error:', err);
    }
  },

  async hasBluetoothPermission() {
    if (Platform.OS !== 'android') return true;
    if (Platform.Version >= 31) {
      const scan = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN);
      const connect = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT);
      return scan && connect;
    }
    return true;
  },

  async hasSMSPermission() {
    if (Platform.OS !== 'android') return false;
    return PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_SMS);
  },
};
