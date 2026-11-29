import test from 'node:test';
import assert from 'node:assert/strict';
import { parseXrandr, argsFor1080, argsToRestore, createResolutionSwitcher } from '../electron/display.js';

const XRANDR = `Screen 0: minimum 320 x 200, current 3840 x 2160, maximum 16384 x 16384
HDMI-1 disconnected (normal left inverted right x axis y axis)
HDMI-2 connected primary 3840x2160+0+0 (normal left inverted right x axis y axis) 1600mm x 900mm
   3840x2160     60.00*+  50.00    59.94    30.00    25.00    24.00    29.97    23.98
   4096x2160     60.00    50.00    59.94
   1920x1080     60.00    50.00    59.94    30.00    24.00    29.97    23.98
   1920x1080i    60.00    50.00    59.94
   1280x720      60.00    50.00    59.94
DP-1 disconnected (normal left inverted right x axis y axis)
`;

test('reads the connected TV output, its current mode and the 1080p rates', () => {
  const info = parseXrandr(XRANDR);
  assert.equal(info.output, 'HDMI-2');
  assert.deepEqual(info.current, { mode: '3840x2160', rate: 60 });
  assert.deepEqual(info.modes.find((m) => m.mode === '1920x1080').rates.slice(0, 3), [60, 50, 59.94]);
  assert.ok(!info.modes.some((m) => m.mode === '1920x1080i'));
});

test('switch to 1080p at 60 Hz and back to 4K 60 Hz; nothing to do when already 1080p', () => {
  const info = parseXrandr(XRANDR);
  assert.deepEqual(argsFor1080(info), ['--output', 'HDMI-2', '--mode', '1920x1080', '--rate', '60.00']);
  assert.deepEqual(argsToRestore(info), ['--output', 'HDMI-2', '--mode', '3840x2160', '--rate', '60.00']);
  assert.equal(argsFor1080({ ...info, current: { mode: '1920x1080', rate: 60 } }), null);
  assert.equal(argsFor1080(parseXrandr('HDMI-2 connected\n   3840x2160 60.00*+\n')), null); // no 1080p mode
});

test('switcher remembers the mode it changed from and restores it once', async () => {
  const calls = [];
  const exec = async (cmd, args) => {
    calls.push(args.join(' '));
    return { code: 0, stdout: args[0] === '--query' ? XRANDR : '' };
  };
  const sw = createResolutionSwitcher({ exec, settle: async () => {} });
  assert.equal(await sw.to1080(), true);
  assert.equal(await sw.restore(), true);
  assert.equal(await sw.restore(), false); // nothing left to restore
  assert.deepEqual(calls, ['--query', '--output HDMI-2 --mode 1920x1080 --rate 60.00', '--output HDMI-2 --mode 3840x2160 --rate 60.00']);
});
