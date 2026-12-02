import test from 'node:test';
import assert from 'node:assert/strict';
import { isNvidiaUrl, isExitKey, plainUserAgent } from '../electron/gfnweb.js';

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

test('Ctrl+Alt+Home or a remote Home key returns to ONYX; plain Home does not', () => {
  assert.ok(isExitKey({ type: 'keyDown', key: 'Home', control: true, alt: true }));
  assert.ok(isExitKey({ type: 'keyDown', key: 'BrowserHome' }));
  assert.ok(isExitKey({ type: 'keyDown', key: 'GoHome' }));
  assert.ok(isExitKey({ type: 'keyDown', key: 'HomePage' }));
  assert.ok(!isExitKey({ type: 'keyDown', key: 'Home' })); // a keyboard's Home stays in the game
  assert.ok(!isExitKey({ type: 'keyDown', key: 'Home' }));
  assert.ok(!isExitKey({ type: 'keyUp', key: 'BrowserHome' }));
});

test('user agent looks like plain Chrome', () => {
  assert.equal(
    plainUserAgent(
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) oled-iptv-player/1.4.5 Chrome/140.0.0.0 Electron/45.0.0 Safari/537.36'
    ),
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
  );
});
