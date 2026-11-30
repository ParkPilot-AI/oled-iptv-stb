import test from 'node:test';
import assert from 'node:assert/strict';
import { packagesFrom, provisionSummary } from '../electron/provision.js';

test('packages.txt parsing matches the helper', () => {
  assert.deepEqual(packagesFrom('# head\nbase linux  mkinitcpio\n\n  sof-firmware alsa-ucm-conf # audio\n'), [
    'base',
    'linux',
    'mkinitcpio',
    'sof-firmware',
    'alsa-ucm-conf',
  ]);
});

test('the row says what is left, and nothing once done', () => {
  assert.equal(provisionSummary([]), '');
  assert.equal(provisionSummary(['bluetooth.service']), 'Turns on Bluetooth for controllers');
  assert.equal(provisionSummary(['sof-firmware']), 'Installs sof-firmware');
  assert.equal(provisionSummary(['sof-firmware', 'kwin', 'libkscreen', 'xorg-xwayland', 'bluetooth.service']), 'Installs sof-firmware, kwin and 2 more');
});
