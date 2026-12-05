import test from 'node:test';
import assert from 'node:assert/strict';
import { isDecodeLog, hwdecReason } from '../electron/mpv.js';

test('keeps decoder log lines only', () => {
  assert.ok(isDecodeLog({ prefix: 'vd', level: 'v', text: 'Could not create device.\n' }));
  assert.ok(isDecodeLog({ prefix: 'vaapi', level: 'error', text: 'libva: vaInitialize failed\n' }));
  assert.ok(!isDecodeLog({ prefix: 'cache', level: 'v', text: 'device busy' }));
  assert.ok(!isDecodeLog({ prefix: 'vd', level: 'v', text: 'Using software decoding.\n' }));
});

test('explains common hardware-decoding failures', () => {
  const r = hwdecReason([
    { prefix: 'vd', text: 'Looking at hwdec hevc-vaapi...' },
    { prefix: 'vd', text: 'Could not create device.' },
  ]);
  assert.equal(r.reason, 'the player couldn’t open the graphics chip’s decoder');
  assert.equal(r.detail, 'vd: Could not create device.');
  assert.equal(hwdecReason([{ prefix: 'vaapi', text: 'libva: vaInitialize failed with error code -1' }]).reason, 'VA-API wouldn’t start inside the player');
  assert.equal(hwdecReason([{ prefix: 'vo/gpu-next', text: 'odd thing about dmabuf' }]).reason, 'see the decoder note');
  assert.deepEqual(hwdecReason([]), { reason: '', detail: '' });
});

test('Linux Auto adds the copy-back fallback; other choices are left alone', async () => {
  const { buildMpvArgs } = await import('../electron/mpv.js');
  const hw = (o) => buildMpvArgs({ ipcPath: '/tmp/x', ...o }).find((a) => a.startsWith('--hwdec='));
  assert.equal(hw({ platform: 'linux' }), '--hwdec=auto-safe,auto-copy');
  assert.equal(hw({ platform: 'win32' }), '--hwdec=auto-safe');
  assert.equal(hw({ platform: 'linux', hwdec: 'vaapi' }), '--hwdec=vaapi');
});
