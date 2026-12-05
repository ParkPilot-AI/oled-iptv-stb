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

import { rateMismatch } from '../electron/kscreen.js';

test('Match frame rate: which refresh rates suit a film', () => {
  assert.ok(rateMismatch(23.98, 23.976) < 0.01);
  assert.ok(rateMismatch(50, 25) < rateMismatch(60, 25));
  assert.equal(rateMismatch(29.97, 59.94), Infinity); // a lower rate than the film never fits
  assert.equal(rateMismatch(60, 23.976), Infinity); // 3:2 judder isn't a match
});

test('HDR → SDR skips per-frame brightness measuring unless asked', () => {
  assert.equal(videoProps({})['hdr-compute-peak'], 'no');
  assert.equal(videoProps({ hdrPeak: 'dynamic' })['hdr-compute-peak'], 'auto');
});
