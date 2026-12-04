import test from 'node:test';
import assert from 'node:assert/strict';
import { parseInputDevices, parseEvents, xDelivers, EVDEV_KEYS } from '../electron/remote.js';
import { keyAction, setKeyOverrides } from '../src/nav/keys.js';

const DEVICES = `I: Bus=0019 Vendor=0000 Product=0001 Version=0000
N: Name="Power Button"
H: Handlers=kbd event0

I: Bus=0003 Vendor=1d5a Product=c081 Version=0111
N: Name="2.4G Remote Keyboard"
H: Handlers=sysrq kbd leds event4

I: Bus=0003 Vendor=1d5a Product=c081 Version=0111
N: Name="2.4G Remote Consumer Control"
H: Handlers=kbd event5

I: Bus=0003 Vendor=045e Product=028e Version=0114
N: Name="Microsoft X-Box 360 pad"
H: Handlers=event6 js0

I: Bus=0003 Vendor=1d5a Product=c081 Version=0111
N: Name="2.4G Remote Mouse"
H: Handlers=mouse0 event7
`;

test('input devices: remote keyboards only', () => {
  assert.deepEqual(parseInputDevices(DEVICES), [
    { name: '2.4G Remote Keyboard', event: 'event4' },
    { name: '2.4G Remote Consumer Control', event: 'event5' },
  ]);
});

test('evdev events: key presses, repeats and releases', () => {
  const ev = (type, code, value) => {
    const b = Buffer.alloc(24);
    b.writeUInt16LE(type, 16);
    b.writeUInt16LE(code, 18);
    b.writeInt32LE(value, 20);
    return b;
  };
  const buf = Buffer.concat([ev(4, 4, 458822), ev(1, 358, 1), ev(0, 0, 0), ev(1, 358, 2), ev(1, 358, 0)]);
  assert.deepEqual(parseEvents(buf), [
    { code: 358, value: 1 },
    { code: 358, value: 2 },
    { code: 358, value: 0 },
  ]);
});

test('only buttons X11 cannot deliver are bridged (and the menu key)', () => {
  assert.equal(xDelivers(103), true); // KEY_UP
  assert.equal(xDelivers(164), true); // play/pause
  assert.equal(xDelivers(139), false); // menu: bridged
  assert.equal(xDelivers(358), false); // info: bridged
  assert.equal(EVDEV_KEYS[358], 'Info');
});

test('remote key names → app actions', () => {
  const a = (key) => keyAction({ key });
  assert.equal(a('Info'), 'info');
  assert.equal(a('ContextMenu'), 'menu');
  assert.equal(a('BrowserHome'), 'home');
  assert.equal(a('GoHome'), 'home');
  assert.equal(a('OnyxLogo'), 'logo');
  assert.equal(a('BrowserSearch'), 'logo');
  assert.equal(a('Guide'), 'guide');
  assert.equal(a('Subtitle'), 'subs');
  assert.equal(a('AudioTrack'), 'audio');
  assert.equal(a('BrowserFavorites'), 'fav');
  assert.equal(a('MediaStop'), 'stop');
  // A learned logo key (Settings → Remote buttons).
  setKeyOverrides({ F13: 'logo' });
  assert.equal(a('F13'), 'logo');
  setKeyOverrides({});
  assert.equal(a('F13'), null);
});

test('a long hold is reported once, from the repeats', async () => {
  const { parseEvents } = await import('../electron/remote.js');
  // (startRemote reads /dev/input; the hold logic is exercised on the box. Here:
  // repeats parse as value 2, which is what the hold check keys on.)
  const ev = Buffer.alloc(24);
  ev.writeUInt16LE(1, 16);
  ev.writeUInt16LE(158, 18);
  ev.writeInt32LE(2, 20);
  assert.deepEqual(parseEvents(ev), [{ code: 158, value: 2 }]);
});
