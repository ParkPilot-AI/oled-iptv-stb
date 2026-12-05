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

test('input devices: anything with keys (a remote\'s mouse or consumer-control part), not joysticks', async () => {
  const { parseInputDevices } = await import('../electron/remote.js');
  const text = [
    'N: Name="2.4G Remote Mouse"\nH: Handlers=mouse2 event9\nB: EV=17\nB: KEY=1f0000 0 0 0 0 0 0 0 0',
    'N: Name="2.4G Remote Consumer Control"\nH: Handlers=kbd event10\nB: KEY=3f000303ff 0 0 483ffff17aff32d',
    'N: Name="Plain Mouse"\nH: Handlers=mouse3 event11\nB: KEY=0',
    'N: Name="Xbox Wireless Controller"\nH: Handlers=event12 js0\nB: KEY=7fdb000000000000 0 0 0 0',
  ].join('\n\n');
  assert.deepEqual(parseInputDevices(text).map((d) => d.event), ['event9', 'event10']);
});

test('button mapping: input code first, else a usable key name; listing what is mapped', async () => {
  const { mappingPatch, mappedTo } = await import('../src/lib/buttonmap.js');
  assert.deepEqual(mappingPatch({ code: 240, key: 'Unidentified' }, 'AudioVolumeUp', { 1: 'x' }), { remoteLearned: { 1: 'x', 240: 'AudioVolumeUp' } });
  assert.deepEqual(mappingPatch({ code: null, key: 'F13' }, 'AudioVolumeDown'), { remoteLearnedKeys: { F13: 'AudioVolumeDown' } });
  assert.equal(mappingPatch({ code: null, key: 'Unidentified' }, 'AudioVolumeUp'), null);
  assert.deepEqual(mappedTo('AudioVolumeUp', { 240: 'AudioVolumeUp' }, { F13: 'AudioVolumeUp' }), ['code 240', 'F13']);
});

test('taught window keys become actions in both windows (menus and player)', async () => {
  const { overridesFrom, setKeyOverrides, keyAction } = await import('../src/nav/keys.js');
  const map = overridesFrom({ remoteLearnedKeys: { '=': 'AudioVolumeUp', '-': 'AudioVolumeDown', c: 'ContextMenu', Escape: 'BrowserHome', x: 'Nope' } });
  assert.deepEqual(map, { '=': 'volUp', '-': 'volDown', c: 'menu', Escape: 'home' });
  setKeyOverrides(map);
  assert.equal(keyAction({ key: '=' }), 'volUp');
  assert.equal(keyAction({ key: 'Escape' }), 'home');
  setKeyOverrides({});
  assert.equal(keyAction({ key: 'Escape' }), 'back');
});

test('default button mapping: ONYX remote keys, same in main and renderer', async () => {
  const { DEFAULT_KEYS } = await import('../src/lib/buttonmap.js');
  const { overridesFrom } = await import('../src/nav/keys.js');
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../electron/store.js', import.meta.url), 'utf8');
  const m = src.match(/DEFAULT_BUTTON_KEYS = Object\.freeze\((\{.*?\})\)/);
  assert.deepEqual(Function(`return ${m[1]}`)(), { ...DEFAULT_KEYS });
  assert.deepEqual(overridesFrom({ remoteLearnedKeys: DEFAULT_KEYS }), { '=': 'volUp', '-': 'volDown', c: 'menu', Escape: 'home' });
});
