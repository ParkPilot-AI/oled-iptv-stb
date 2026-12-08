import test from 'node:test';
import assert from 'node:assert/strict';
import { parseKscreen, modeForRate, filmArgs, restoreArgs, createKscreenDisplay, edidHdr, hdrBlame } from '../electron/kscreen.js';
import { holeFor, videoMargins, pipRect } from '../electron/pip.js';
import { buildMpvArgs } from '../electron/mpv.js';

const mode = (id, w, h, refreshRate) => ({ id: String(id), name: `${w}x${h}@${refreshRate}`, size: { width: w, height: h }, refreshRate });
const KS = {
  outputs: [
    { id: 1, name: 'HDMI-A-1', connected: false, enabled: false, modes: [] },
    {
      id: 2,
      name: 'HDMI-A-2',
      connected: true,
      enabled: true,
      currentModeId: '1',
      hdr: false, // listed: the TV can do HDR
      modes: [
        mode(1, 3840, 2160, 60),
        mode(2, 3840, 2160, 50),
        mode(3, 3840, 2160, 24),
        mode(4, 3840, 2160, 23.976),
        mode(5, 1920, 1080, 60),
        mode(6, 1920, 1080, 59.94),
      ],
    },
  ],
};

test('kscreen-doctor JSON: the TV, its mode and film modes', () => {
  const info = parseKscreen(JSON.stringify(KS));
  assert.equal(info.name, 'HDMI-A-2');
  assert.deepEqual(info.current, { id: '1', w: 3840, h: 2160, rate: 60 });
  assert.equal(modeForRate(info, 23.976).id, '4');
  assert.equal(modeForRate(info, 25).id, '2'); // 50 Hz = 2 × 25
  assert.equal(modeForRate(info, 60), null);
  assert.equal(parseKscreen('not json'), null);
});

test('one kscreen-doctor call per film: rate + HDR together, and back', () => {
  assert.deepEqual(filmArgs('HDMI-A-2', { mode: { id: '4' }, hdr: true }), [
    'output.HDMI-A-2.mode.4',
    'output.HDMI-A-2.hdr.enable',
    'output.HDMI-A-2.wcg.enable',
  ]);
  assert.deepEqual(filmArgs('HDMI-A-2', {}), []);
  assert.deepEqual(restoreArgs({ name: 'HDMI-A-2', mode: { id: '1' }, hdr: true }), [
    'output.HDMI-A-2.mode.1',
    'output.HDMI-A-2.hdr.disable',
    'output.HDMI-A-2.wcg.disable',
  ]);
  assert.deepEqual(restoreArgs({ name: 'HDMI-A-2', mode: null, hdr: false }), []);
});

test('kscreen display: adapt then restore issue the right commands', async () => {
  const calls = [];
  const exec = async (cmd, args) => {
    calls.push(args.join(' '));
    return args[0] === '-j' ? { code: 0, stdout: JSON.stringify(KS) } : { code: 0, stdout: '' };
  };
  const d = createKscreenDisplay({ exec, settle: async () => {} });
  assert.equal(await d.adapt({ fps: 23.976, hdr: true }), true);
  assert.equal(d.switched, true);
  assert.equal(await d.restoreFilm(), true);
  assert.deepEqual(calls, [
    '-j',
    'output.HDMI-A-2.mode.4 output.HDMI-A-2.hdr.enable output.HDMI-A-2.wcg.enable',
    'output.HDMI-A-2.mode.1 output.HDMI-A-2.hdr.disable output.HDMI-A-2.wcg.disable',
  ]);
  // SDR film already at a fitting rate: nothing to do, nothing to undo.
  calls.length = 0;
  assert.equal(await d.adapt({ fps: 60, hdr: false }), false);
  assert.equal(await d.restoreFilm(), false);
  assert.deepEqual(calls, ['-j']);
});

test('mini-player on Wayland: a see-through hole + matching mpv margins', () => {
  const display = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 };
  assert.equal(holeFor('full', display), null);
  const hole = holeFor('dock', display);
  const r = pipRect('dock', display);
  assert.equal(Math.round(hole.x * 1920), r.x);
  assert.equal(Math.round(hole.w * 1920), r.width);
  const m = videoMargins(hole);
  assert.ok(Math.abs(m.left + hole.w + m.right - 1) < 0.001);
  assert.ok(Math.abs(m.top + hole.h + m.bottom - 1) < 0.001);
  assert.deepEqual(videoMargins(null), { left: 0, right: 0, top: 0, bottom: 0 });
});

test('mpv on Wayland: gpu-next, its own app id, HDR hint', () => {
  const a = buildMpvArgs({ ipcPath: '/tmp/x', session: 'wayland' });
  assert.ok(a.includes('--vo=gpu-next'));
  assert.ok(a.includes('--wayland-app-id=onyx-mpv'));
  assert.ok(a.includes('--target-colorspace-hint=auto'));
  // Not Vulkan: its driver's colour-management surface clashes with mpv's own.
  assert.ok(a.includes('--gpu-api=opengl'));
  assert.ok(!buildMpvArgs({ ipcPath: '/tmp/x' }).includes('--gpu-api=opengl'));
  // mpv takes the last --title: not "ONYX", which the menus window's rules match.
  assert.equal(a.filter((x) => x.startsWith('--title=')).pop(), '--title=ONYX video');
  assert.ok(!a.includes('--vo=gpu'));
  assert.ok(buildMpvArgs({ ipcPath: '/tmp/x' }).includes('--vo=gpu'));
});

test("Wayland start: the TV's biggest resolution, UI scaled to match", async () => {
  const { desktopArgs, modeForDesktop, scaleFor } = await import('../electron/kscreen.js');
  const at1080 = parseKscreen({ outputs: [{ ...KS.outputs[1], currentModeId: '5', scale: 1 }] });
  assert.equal(modeForDesktop(at1080).id, '1'); // 3840×2160 @ 60
  assert.deepEqual(desktopArgs(at1080), ['output.HDMI-A-2.mode.1', 'output.HDMI-A-2.scale.2']);
  const at4k = parseKscreen({ outputs: [{ ...KS.outputs[1], scale: 2 }] });
  assert.deepEqual(desktopArgs(at4k), []); // already right
  assert.deepEqual(desktopArgs(parseKscreen({ outputs: [{ ...KS.outputs[1], scale: 1 }] })), ['output.HDMI-A-2.scale.2']);
  assert.equal(scaleFor(1080), 1);
  assert.equal(scaleFor(2160), 2);
});

test('HDR film: TV without HDR, or HDR refused — the refresh rate still switches', async () => {
  const run = async (outputs, failHdr) => {
    const calls = [];
    const exec = async (cmd, args) => {
      calls.push(args.join(' '));
      if (args[0] === '-j') return { code: 0, stdout: JSON.stringify({ outputs }) };
      return { code: failHdr && args.some((a) => a.includes('.hdr.')) ? 1 : 0, stdout: '' };
    };
    const d = createKscreenDisplay({ exec, settle: async () => {}, edid: () => null });
    const ok = await d.adapt({ fps: 23.976, hdr: true });
    return { ok, calls: calls.slice(1), status: d.hdrStatus };
  };
  const tv = KS.outputs[1];
  const { hdr: _h, ...noHdr } = tv;
  let r = await run([noHdr], false);
  assert.deepEqual(r, { ok: true, calls: ['output.HDMI-A-2.mode.4'], status: 'unknown' });
  r = await run([tv], true);
  assert.deepEqual(r, {
    ok: true,
    calls: ['output.HDMI-A-2.mode.4 output.HDMI-A-2.hdr.enable output.HDMI-A-2.wcg.enable', 'output.HDMI-A-2.mode.4'],
    status: 'failed',
  });
  r = await run([tv], false);
  assert.equal(r.status, 'on');
});

/** A 256-byte EDID: base block + CTA-861 block with the given data blocks. */
function makeEdid(blocks) {
  const e = Buffer.alloc(256);
  e.set([0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x00], 0);
  const data = blocks.flat();
  e.set([0x02, 0x03, 4 + data.length, 0x00, ...data], 128);
  return e;
}

test('TV EDID: HDR10 and BT.2020 decide who to blame when KWin offers no HDR', () => {
  const hdrTv = makeEdid([
    [0xe3, 0x05, 0xc0, 0x00], // colorimetry: BT2020 YCC + RGB
    [0xe3, 0x06, 0x0d, 0x01], // HDR static metadata: SDR, PQ, HLG
  ]);
  assert.deepEqual(edidHdr(hdrTv), { pq: true, hlg: true, bt2020: true });
  assert.equal(hdrBlame(hdrTv), 'box');
  const sdrTv = makeEdid([[0xe3, 0x05, 0x00, 0x00]]);
  assert.deepEqual(edidHdr(sdrTv), { pq: false, hlg: false, bt2020: false });
  assert.equal(hdrBlame(sdrTv), 'tv');
  assert.equal(hdrBlame(null), 'unknown');
  assert.equal(hdrBlame(Buffer.alloc(10)), 'unknown');
});

test('start: 4K at 60 Hz from 4K 30/24, and HDR on or off as set', async () => {
  const { desktopArgs } = await import('../electron/kscreen.js');
  const at24 = parseKscreen({ outputs: [{ ...KS.outputs[1], currentModeId: '3', scale: 2 }] });
  assert.deepEqual(desktopArgs(at24), ['output.HDMI-A-2.mode.1']);
  const at4k = parseKscreen({ outputs: [{ ...KS.outputs[1], scale: 2 }] });
  assert.deepEqual(desktopArgs(at4k, { hdr: true }), ['output.HDMI-A-2.hdr.enable', 'output.HDMI-A-2.wcg.enable']);
  assert.deepEqual(desktopArgs(at4k, { hdr: false }), []);
  const hdrOn = parseKscreen({ outputs: [{ ...KS.outputs[1], scale: 2, hdr: true }] });
  assert.deepEqual(desktopArgs(hdrOn, { hdr: true }), []);
  assert.deepEqual(desktopArgs(hdrOn, { hdr: false }), ['output.HDMI-A-2.hdr.disable', 'output.HDMI-A-2.wcg.disable']);
  const noHdr = parseKscreen({ outputs: [{ ...KS.outputs[1], scale: 2, hdr: undefined }].map(({ hdr, ...o }) => o) });
  assert.deepEqual(desktopArgs(noHdr, { hdr: true }), []); // the TV/box can't: nothing to ask
});

test('HDR always on: an HDR film needs no HDR switch and reports on', async () => {
  const calls = [];
  const exec = async (cmd, args) => {
    calls.push(args);
    return args[0] === '-j' ? { code: 0, stdout: JSON.stringify({ outputs: [{ ...KS.outputs[1], hdr: true }] }) } : { code: 0 };
  };
  const d = createKscreenDisplay({ exec, settle: async () => {} });
  assert.equal(await d.adapt({ fps: 23.976, hdr: true }), true);
  assert.deepEqual(calls[1], ['output.HDMI-A-2.mode.4']);
  assert.equal(d.hdrStatus, 'on');
  await d.restoreFilm();
  assert.deepEqual(calls.at(-1), ['output.HDMI-A-2.mode.1']); // HDR stays on
});

test('parseKscreen: on a laptop the TV wins over the built-in panel', () => {
  const ks = {
    outputs: [
      { id: 1, name: 'eDP-1', connected: true, enabled: true, currentModeId: '1', modes: [mode(1, 1920, 1080, 60)] },
      { id: 2, name: 'HDMI-A-1', connected: true, enabled: true, currentModeId: '2', modes: [mode(2, 3840, 2160, 60)], hdr: false },
    ],
  };
  assert.equal(parseKscreen(ks).name, 'HDMI-A-1');
  ks.outputs[1].connected = false;
  assert.equal(parseKscreen(ks).name, 'eDP-1');
});
