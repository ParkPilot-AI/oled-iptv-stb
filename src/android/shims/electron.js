// The two Electron APIs the shared back-end modules use, on Android.
import { Buffer } from './buffer.js';

export const app = {
  getPath: () => window.OnyxNative.dataDir(),
  getVersion: () => window.OnyxNative.version?.() || '0',
};

// Passwords: encrypted with a key in the Android Keystore (native side).
export const safeStorage = {
  isEncryptionAvailable: () => !!window.OnyxNative?.encrypt,
  encryptString: (plain) => Buffer.from(window.OnyxNative.encrypt(plain), 'base64'),
  decryptString: (buf) => window.OnyxNative.decrypt(Buffer.from(buf).toString('base64')),
};
export default { app, safeStorage };
