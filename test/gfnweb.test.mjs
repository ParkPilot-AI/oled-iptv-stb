import test from 'node:test';
import assert from 'node:assert/strict';
import { isNvidiaUrl } from '../electron/gfnweb.js';

test('the GeForce NOW window only loads NVIDIA pages over https', () => {
  for (const ok of [
    'https://play.geforcenow.com/mall/',
    'https://login.nvidia.com/authorize?x=1',
    'https://www.nvidia.com/en-gb/',
    'https://prod.cloudmatchbeta.nvidiagrid.net/',
  ])
    assert.ok(isNvidiaUrl(ok), ok);
  for (const bad of ['http://play.geforcenow.com/', 'https://evilnvidia.com/', 'https://nvidia.com.evil.io/', 'file:///etc/passwd', 'javascript:alert(1)'])
    assert.ok(!isNvidiaUrl(bad), bad);
});
