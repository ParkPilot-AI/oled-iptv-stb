// electron/hardware.js on Android: the box is described by the native side.
export function readHardware() {
  try {
    return JSON.parse(window.OnyxNative.hardware());
  } catch {
    return null;
  }
}
export const isLowPower = () => false;
