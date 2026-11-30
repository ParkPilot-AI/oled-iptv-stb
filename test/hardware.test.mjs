import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyHardware } from '../electron/hardware.js';
import { videoProps } from '../electron/mpvprops.js';

const cpu = (name, n = 4) => Array.from({ length: n }, (_, i) => `processor\t: ${i}\nmodel name\t: ${name}\n`).join('\n');

test('Beelink EQ14 (N150) is low power', () => {
  const hw = classifyHardware({ cpuinfo: cpu('Intel(R) N150'), product: 'EQ14\n', vendor: 'AZW\n', memKb: 16_000_000 });
  assert.equal(hw.lowPower, true);
  assert.equal(hw.cpu, 'Intel N150');
  assert.equal(hw.model, 'Beelink EQ14');
  assert.equal(hw.threads, 4);
  assert.equal(hw.memGb, 15);
});

test('other low-power chips', () => {
  for (const n of ['Intel(R) N100', 'Intel(R) Celeron(R) N5105 @ 2.00GHz', 'Intel(R) Pentium(R) Silver J5005 CPU @ 1.50GHz', 'Intel(R) Core(TM) i3-N305'])
    assert.equal(classifyHardware({ cpuinfo: cpu(n) }).lowPower, true, n);
});

test('OptiPlex desktop chips are not low power; junk DMI is hidden', () => {
  const hw = classifyHardware({ cpuinfo: cpu('Intel(R) Core(TM) i5-8500T CPU @ 2.10GHz', 6), product: 'OptiPlex 3060', vendor: 'Dell Inc.' });
  assert.equal(hw.lowPower, false);
  assert.equal(hw.cpu, 'Intel Core i5-8500T');
  assert.equal(hw.model, 'Dell Inc. OptiPlex 3060');
  assert.equal(classifyHardware({ cpuinfo: cpu('X'), product: 'To be filled by O.E.M.', vendor: 'Default string' }).model, '');
});

test('High upscaling is capped on low-power boxes', () => {
  assert.equal(videoProps({ upscaling: 'high' }).scale, 'ewa_lanczossharp');
  assert.equal(videoProps({ upscaling: 'high' }, { lowPower: true }).scale, 'spline36');
  assert.equal(videoProps({ upscaling: 'fast' }, { lowPower: true }).scale, 'bilinear');
});

import { outputsFromSinks, pickHdmiSink } from '../electron/audio.js';

test('SOF/UCM sound (N150): one output per sink, unplugged HDMI hidden, plugged one picked', () => {
  const card = 'alsa_card.pci-0000_00_1f.3-platform-skl_hda_dsp_generic';
  const pre = 'alsa_output.pci-0000_00_1f.3-platform-skl_hda_dsp_generic.';
  const sink = (n, port, desc, type, availability) => ({
    name: pre + n,
    description: desc,
    active_port: port,
    ports: [{ name: port, description: desc, type, availability }],
  });
  const sinks = [
    sink('HiFi__HDMI1__sink', '[Out] HDMI1', 'HDMI / DisplayPort 1 Output', 'HDMI', 'not available'),
    sink('HiFi__HDMI2__sink', '[Out] HDMI2', 'HDMI / DisplayPort 2 Output', 'HDMI', 'available'),
    sink('HiFi__HDMI3__sink', '[Out] HDMI3', 'HDMI / DisplayPort 3 Output', 'HDMI', 'availability unknown'),
    sink('HiFi__Headphones__sink', '[Out] Headphones', 'Headphones', 'Headphones', 'not available'),
  ];
  const cards = [{ name: card, profiles: { HiFi: {}, off: {} } }];
  const outs = outputsFromSinks(sinks, cards);
  assert.deepEqual(
    outs.map((o) => o.label),
    ['TV (HDMI 2)', 'TV (HDMI 3)', 'Headphone jack / speakers']
  );
  assert.equal(pickHdmiSink(outs).sink, pre + 'HiFi__HDMI2__sink');
  // Classic HDA cards (OptiPlex) are listed by profile, not by sink.
  assert.deepEqual(outputsFromSinks(sinks, [{ name: card, profiles: { 'output:hdmi-stereo': {} } }]), []);
});

import { parseXrandr, argsForRate, rateMismatch } from '../electron/display.js';

const XR = `Screen 0: minimum 320 x 200, current 3840 x 2160, maximum 16384 x 16384
HDMI-1 disconnected (normal left inverted right x axis y axis)
HDMI-2 connected primary 3840x2160+0+0 (normal left inverted right x axis y axis) 1210mm x 680mm
   3840x2160     60.00*+  50.00    30.00    29.97    25.00    24.00    23.98
   1920x1080     60.00    59.94    50.00    24.00    23.98
`;

test('Match frame rate: films go to 23.98 Hz, 25 fps to 50/25, live 60 stays', () => {
  const info = parseXrandr(XR);
  assert.equal(info.output, 'HDMI-2');
  assert.deepEqual(argsForRate(info, 23.976), ['--output', 'HDMI-2', '--mode', '3840x2160', '--rate', '23.98']);
  assert.deepEqual(argsForRate(info, 24), ['--output', 'HDMI-2', '--mode', '3840x2160', '--rate', '24.00']);
  assert.equal(argsForRate(info, 25).at(-1), '25.00');
  assert.equal(argsForRate(info, 50).at(-1), '50.00');
  assert.equal(argsForRate(info, 59.94), null); // no 59.94 Hz at 4K: stay at 60
  assert.equal(rateMismatch(29.97, 59.94), Infinity); // a lower rate than the film never fits
  assert.equal(argsForRate(info, 60), null); // already right
  // Already at 23.98: nothing to do.
  assert.equal(argsForRate({ ...info, current: { mode: '3840x2160', rate: 23.98 } }, 23.976), null);
});

test('HDR → SDR skips per-frame brightness measuring unless asked', () => {
  assert.equal(videoProps({})['hdr-compute-peak'], 'no');
  assert.equal(videoProps({ hdrPeak: 'dynamic' })['hdr-compute-peak'], 'auto');
});
