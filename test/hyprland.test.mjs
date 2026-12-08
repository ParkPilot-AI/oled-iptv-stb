import test from 'node:test';
import assert from 'node:assert/strict';
import { pickTv, parseMode, monitorInfo, monitorLua, windowRules, createHyprland, isHyprland, lua, exact } from '../electron/hyprland.js';

const TV = {
  name: 'HDMI-A-1',
  width: 3840,
  height: 2160,
  refreshRate: 60,
  x: 320,
  y: 360,
  scale: 2,
  transform: 0,
  focused: false,
  disabled: false,
  currentFormat: 'XBGR2101010',
  colorManagementPreset: 'hdr',
  sdrBrightness: 1,
  sdrSaturation: 1,
  availableModes: ['3840x2160@60.00Hz', '3840x2160@59.94Hz', '3840x2160@50.00Hz', '3840x2160@25.00Hz', '3840x2160@23.98Hz', '1920x1080@60.00Hz'],
};
const PANEL = { name: 'eDP-1', width: 2560, height: 1600, refreshRate: 60.03, x: 480, y: 1440, scale: 1.6, focused: true, disabled: false, availableModes: [] };

// A minimal EDID: base block + CTA block with Colorimetry (BT.2020) and HDR static metadata (PQ).
function hdrEdid() {
  const b = Buffer.alloc(256);
  b.set([0, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0], 0);
  b[128] = 0x02;
  b[129] = 3;
  b[130] = 4 + 3 + 4; // DTDs start after the data blocks
  b.set([0xe2, 0x05, 0xe0], 132); // extended tag 5 (colorimetry), BT2020 bits
  b.set([0xe3, 0x06, 0x05, 0x01], 135); // extended tag 6 (HDR), SDR + PQ
  return b;
}

test('Hyprland is detected from its instance signature; ONYX_HYPRLAND=0 opts out', () => {
  assert.equal(isHyprland({ HYPRLAND_INSTANCE_SIGNATURE: 'abc' }), true);
  assert.equal(isHyprland({ HYPRLAND_INSTANCE_SIGNATURE: 'abc', ONYX_HYPRLAND: '0' }), false);
  assert.equal(isHyprland({}), false);
});

test('the TV is the first screen that is not a laptop panel', () => {
  assert.equal(pickTv([PANEL, TV]).name, 'HDMI-A-1');
  assert.equal(pickTv([PANEL]).name, 'eDP-1');
  assert.equal(pickTv([{ ...TV, disabled: true }, PANEL]).name, 'eDP-1');
  assert.equal(pickTv([]), null);
});

test('modes parse, and the current one is found', () => {
  assert.deepEqual(parseMode('3840x2160@23.98Hz'), { id: '3840x2160@23.98', w: 3840, h: 2160, rate: 23.98 });
  assert.equal(parseMode('nonsense'), null);
  const info = monitorInfo(TV);
  assert.equal(info.current.id, '3840x2160@60.00');
  assert.equal(info.hdr, true);
  assert.equal(info.modes.length, 6);
});

test('hl.monitor keeps position, scale, 10-bit and HDR, changing only what is asked', () => {
  const l = monitorLua(TV, { mode: '3840x2160@23.98' });
  assert.match(
    l,
    /^hl\.monitor\(\{ output = "HDMI-A-1", mode = "3840x2160@23\.98", position = "320x360", scale = 2, transform = 0, bitdepth = 10, cm = "hdr" \}\)$/
  );
  const sdr = monitorLua({ ...TV, currentFormat: 'XRGB8888', colorManagementPreset: 'srgb' });
  assert.match(sdr, /mode = "3840x2160@60\.000"/);
  assert.doesNotMatch(sdr, /bitdepth/);
  assert.match(monitorLua({ ...TV, currentFormat: 'XRGB8888', colorManagementPreset: 'srgb' }, { cm: 'hdr' }), /bitdepth = 10, cm = "hdr"/);
});

test('window rules: mpv never focused; menus and overlay float at the TV size, no full screen', () => {
  const [mpv, menus, osd] = windowRules({ name: 'HDMI-A-1', width: 1920, height: 1080 });
  assert.match(mpv, /class = "\^onyx-mpv\$"/);
  assert.match(mpv, /no_focus = true/);
  assert.match(mpv, /monitor = "HDMI-A-1"/);
  assert.match(menus, /title = "\^ONYX\$"/);
  assert.match(osd, /title = "\^ONYX overlay\$"/);
  for (const r of [menus, osd]) {
    assert.match(r, /float = true, size = "1920 1080", move = "0 0", monitor = "HDMI-A-1"/);
    assert.match(r, /suppress_event = "fullscreen maximize"/);
  }
  // No TV known: no size or monitor, still valid rules.
  assert.doesNotMatch(windowRules(null)[1], / size = |monitor = /);
});

test('Lua strings and title patterns are escaped', () => {
  assert.equal(lua('a"b\\c'), '"a\\"b\\\\c"');
  assert.equal(exact('ONYX (1).x'), '^ONYX \\(1\\)\\.x$');
});

function fakeHyprctl(monitors) {
  const calls = [];
  const exec = async (cmd, args) => {
    calls.push(args);
    if (args[0] === 'monitors') return { code: 0, stdout: JSON.stringify(monitors) };
    if (args[0] === 'eval' && /mode = "1\.0"/.test(args[1])) return { code: 0, stdout: 'error: bad mode' };
    return { code: 0, stdout: 'ok' };
  };
  return { exec, calls };
}
const noWait = async () => {};

test('films: 23.976 fps switches the TV to 23.98 Hz, and back afterwards', async () => {
  const { exec, calls } = fakeHyprctl([PANEL, TV]);
  const h = createHyprland({ exec, settle: noWait, edid: hdrEdid, env: {} });
  assert.equal(await h.adapt({ fps: 23.976, hdr: true }), true);
  assert.equal(h.hdrStatus, 'on'); // already in HDR
  assert.equal(h.switched, true);
  const evals = calls.filter((a) => a[0] === 'eval').map((a) => a[1]);
  assert.match(evals[0], /mode = "3840x2160@23\.98"/);
  assert.equal(await h.restoreFilm(), true);
  assert.match(calls.at(-1)[1], /mode = "3840x2160@60\.000".*cm = "hdr"/);
  assert.equal(h.switched, false);
});

test('films: 60 fps live sport changes nothing; SDR TV gets HDR for an HDR film', async () => {
  const { exec, calls } = fakeHyprctl([{ ...TV, colorManagementPreset: 'srgb', currentFormat: 'XRGB8888' }]);
  const h = createHyprland({ exec, settle: noWait, edid: hdrEdid, env: {} });
  assert.equal(await h.adapt({ fps: 60 }), false);
  assert.equal(calls.filter((a) => a[0] === 'eval').length, 0);
  assert.equal(await h.adapt({ fps: 60, hdr: true }), true);
  assert.equal(h.hdrStatus, 'on');
  assert.match(calls.at(-1)[1], /bitdepth = 10, cm = "hdr"/);
  await h.restoreFilm();
  assert.match(calls.at(-1)[1], /cm = "srgb"/);
});

test('a TV without HDR is blamed, and nothing switches', async () => {
  const { exec } = fakeHyprctl([{ ...TV, colorManagementPreset: 'srgb' }]);
  const h = createHyprland({ exec, settle: noWait, edid: () => null, env: {} });
  assert.equal(await h.adapt({ fps: 60, hdr: true }), false);
  assert.equal(h.hdrStatus, 'unknown');
});

test('setup adds the rules and focuses the TV; focus and sleep go through dispatchers', async () => {
  const { exec, calls } = fakeHyprctl([PANEL, TV]);
  const h = createHyprland({ exec, settle: noWait, edid: hdrEdid, env: {} });
  assert.equal(await h.setup(), true);
  assert.equal(h.tv, 'HDMI-A-1');
  const rules = calls.filter((a) => a[0] === 'eval');
  assert.equal(rules.length, 3);
  assert.match(rules[1][1], /size = "1920 1080"/); // 4K at 2× = 1920×1080 logical
  assert.deepEqual(calls.at(-1), ['dispatch', 'hl.dsp.focus({ monitor = "HDMI-A-1" })']);
  await h.focus('ONYX overlay');
  assert.deepEqual(calls.at(-1), ['dispatch', 'hl.dsp.focus({ window = "title:^ONYX overlay$" })']);
  await h.dpms(false);
  assert.deepEqual(calls.at(-1), ['dispatch', 'hl.dsp.dpms({ action = "disable", monitor = "HDMI-A-1" })']);
});

test('focus is free only when nothing, or ONYX’s video, has it', async () => {
  const mk = (w) => createHyprland({ exec: async () => ({ code: 0, stdout: JSON.stringify(w) }), env: {} });
  assert.equal(await mk({}).focusIsFree(), true);
  assert.equal(await mk({ address: '0x1', class: 'onyx-mpv' }).focusIsFree(), true);
  assert.equal(await mk({ address: '0x2', class: 'firefox' }).focusIsFree(), false);
});

test('HDR always on: turned on at start if the desktop has it off, put back on quit', async () => {
  const { exec, calls } = fakeHyprctl([{ ...TV, colorManagementPreset: 'srgb', currentFormat: 'XRGB8888' }]);
  const sync = [];
  const h = createHyprland({ exec, settle: noWait, edid: hdrEdid, env: {}, execSync: (c, a) => sync.push(a) });
  assert.equal(await h.desktop({ hdr: true }), true);
  assert.match(calls.at(-1)[1], /cm = "hdr"/);
  // Already HDR in the desktop config: nothing to do.
  const { exec: exec2, calls: calls2 } = fakeHyprctl([TV]);
  assert.equal(await createHyprland({ exec: exec2, settle: noWait, edid: hdrEdid, env: {} }).desktop({ hdr: true }), false);
  assert.equal(calls2.filter((a) => a[0] === 'eval').length, 0);
  // Setting back to "HDR films only": the desktop's own mode returns.
  assert.equal(await h.desktop({ hdr: false }), true);
  assert.match(calls.at(-1)[1], /cm = "srgb"/);
});
