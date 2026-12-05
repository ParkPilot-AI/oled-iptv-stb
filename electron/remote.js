// TV remotes (USB 2.4 GHz dongles, Bluetooth): read their buttons straight from the
// kernel (evdev), so ONYX also gets the ones the display system can't pass on.
// XKB keymaps (X11 and Wayland alike) only carry key codes up to 255: Info (358),
// Guide, Assistant/logo keys and friends never reach the app through the window. The
// menu key (139) arrives as a key Chromium doesn't name. These are read here and handed to the app as ordinary key names; the
// app drops a press it already got through the window within a moment (see App.jsx).
// The kiosk user is in the 'input' group (installer), so no root is needed.
// Pure parts are unit-tested (test/remote.test.mjs).
import fs from 'node:fs';
import { spawn } from 'node:child_process';

/** Linux input key codes → the key names the app understands (src/nav/keys.js). */
export const EVDEV_KEYS = {
  // Volume: also read here, so it works whichever window has focus, and even when
  // the compositor or X keeps the media keys for itself (the window copy, if it
  // arrives too, is dropped as a duplicate).
  113: 'AudioVolumeMute', // KEY_MUTE
  114: 'AudioVolumeDown', // KEY_VOLUMEDOWN
  115: 'AudioVolumeUp', // KEY_VOLUMEUP
  139: 'ContextMenu', // KEY_MENU (≡)
  357: 'ContextMenu', // KEY_OPTION
  358: 'Info', // KEY_INFO (i)
  362: 'Guide', // KEY_PROGRAM
  365: 'Guide', // KEY_EPG
  364: 'BrowserFavorites', // KEY_FAVORITES
  370: 'Subtitle', // KEY_SUBTITLE
  392: 'AudioTrack', // KEY_AUDIO
  402: 'ChannelUp', // KEY_CHANNELUP
  403: 'ChannelDown', // KEY_CHANNELDOWN
  582: 'OnyxLogo', // KEY_VOICECOMMAND (assistant / logo button on many remotes)
  583: 'OnyxLogo', // KEY_ASSISTANT
};

/** Codes the window gets (≤ 247), apart from the ones above: never read from evdev. */
export const xDelivers = (code) => code <= 247 && !(code in EVDEV_KEYS);

/**
 * /proc/bus/input/devices → keyboards worth watching: [{ name, event }].
 * Game controllers are left to the gamepad API; the power button and the like are
 * not keyboards ('kbd' handler) or are filtered by name.
 */
export function parseInputDevices(text) {
  const out = [];
  for (const block of String(text || '').split(/\n\s*\n/)) {
    const name = /^N: Name="(.*)"$/m.exec(block)?.[1] || '';
    const handlers = /^H: Handlers=(.*)$/m.exec(block)?.[1] || '';
    const event = /\b(event\d+)\b/.exec(handlers)?.[1];
    // Any device with keys: not only "keyboards" — a remote's volume buttons often
    // come from its mouse or consumer-control part, which has no kbd handler.
    const keys = /^B: KEY=(.*)$/m.exec(block)?.[1] || '';
    const hasKeys = /\bkbd\b/.test(handlers) || /[1-9a-f]/i.test(keys);
    if (!event || !hasKeys || /\bjs\d+\b/.test(handlers)) continue;
    if (/x-?box|controller|gamepad|joystick|power button|sleep button|video bus|lid switch|pc speaker|hdmi|hda intel/i.test(name)) continue;
    out.push({ name, event });
  }
  return out;
}

/** Raw evdev bytes (24-byte input_event, 64-bit) → [{ code, value }] key events. */
export function parseEvents(buf) {
  const out = [];
  for (let o = 0; o + 24 <= buf.length; o += 24) {
    const type = buf.readUInt16LE(o + 16);
    if (type !== 1) continue; // EV_KEY only
    out.push({ code: buf.readUInt16LE(o + 18), value: buf.readInt32LE(o + 20) });
  }
  return out;
}

/**
 * startRemote({ onKey, onRaw, logoCode }): onKey({ key, type, repeat }) for mapped
 * buttons; onRaw({ code, device }) for every press (the Remote buttons tester in
 * Settings, and learning which code the logo button sends). setLogoCode(n) maps one
 * extra code to the logo button.
 */
export function startRemote({ onKey, onRaw = () => {}, onHold = () => {}, holdMs = 8000, logoCode = null, learned = {}, intervalMs = 5000 }) {
  if (process.platform !== 'linux') return { stop() {}, setLogoCode() {}, setLearned() {} };
  const readers = new Map(); // event → child process
  const downAt = new Map(); // code → when it went down (for long holds)
  const held = new Set(); // codes whose hold was already reported
  let logo = Number(logoCode) || null;
  // Buttons taught in Settings → Remote buttons: input code → key name (e.g. 'AudioVolumeUp').
  let taught = { ...(learned || {}) };

  const watch = ({ event, name }) => {
    if (readers.has(event)) return;
    try {
      fs.accessSync(`/dev/input/${event}`, fs.constants.R_OK);
    } catch {
      return; // not in the input group (yet): nothing to read
    }
    // cat keeps the read off Node's thread pool (evdev reads block).
    const p = spawn('cat', [`/dev/input/${event}`], { stdio: ['ignore', 'pipe', 'ignore'] });
    readers.set(event, p);
    let rest = Buffer.alloc(0);
    p.stdout.on('data', (chunk) => {
      const buf = Buffer.concat([rest, chunk]);
      const whole = buf.length - (buf.length % 24);
      rest = buf.subarray(whole);
      for (const { code, value } of parseEvents(buf.subarray(0, whole))) {
        if (value === 1) {
          onRaw({ code, device: name });
          downAt.set(code, Date.now());
          held.delete(code);
        } else if (value === 0) downAt.delete(code);
        else if (value === 2 && downAt.has(code) && !held.has(code) && Date.now() - downAt.get(code) >= holdMs) {
          held.add(code);
          onHold({ code, device: name });
        }
        const own = taught[code] || (logo && code === logo ? 'OnyxLogo' : null);
        const key = own || EVDEV_KEYS[code];
        if (!key || (xDelivers(code) && !own)) continue;
        if (value === 0) onKey({ key, type: 'keyup', repeat: false });
        else onKey({ key, type: 'keydown', repeat: value === 2 });
      }
    });
    p.on('exit', () => readers.delete(event));
  };

  const scan = () => {
    let text;
    try {
      text = fs.readFileSync('/proc/bus/input/devices', 'utf8');
    } catch {
      return;
    }
    for (const d of parseInputDevices(text)) watch(d);
  };
  scan();
  const t = setInterval(scan, intervalMs); // remotes that connect later (Bluetooth, dongles)
  return {
    stop() {
      clearInterval(t);
      for (const p of readers.values()) p.kill();
      readers.clear();
    },
    setLogoCode(n) {
      logo = Number(n) || null;
    },
    setLearned(map) {
      taught = { ...(map || {}) };
    },
  };
}
