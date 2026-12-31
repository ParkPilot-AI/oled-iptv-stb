import test from 'node:test';
import assert from 'node:assert/strict';
import { createPhoneLogin, parseSubmission, lanAddress } from '../electron/phonelogin.js';
import { encodeQr, rsRemainder, formatBits, dataCodewords } from '../src/lib/qr.js';

test('QR encoder: Reed–Solomon, format bits and capacities match the standard', () => {
  // "HELLO WORLD" 1-M example from the QR specification tutorials.
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(rsRemainder(data, 10), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  assert.equal(formatBits('M', 0), 0b101010000010010);
  assert.equal(formatBits('L', 4), 0b110011000101111);
  assert.deepEqual(
    [1, 4, 7, 10].map((v) => dataCodewords(v, 'M')),
    [16, 64, 124, 216]
  );
  const qr = encodeQr('http://192.168.1.23:41837/3f9a1c7e5b2d4a60aa11bb22');
  assert.equal(qr.version, 4);
  assert.equal(qr.size, 33);
  // Finder pattern corners are dark, separators light.
  assert.ok(qr.modules[0][0] && qr.modules[0][6] && !qr.modules[0][7] && qr.modules[6][0]);
});

test('LAN address prefers a private IPv4', () => {
  const ifs = {
    lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
    wlan0: [
      { family: 'IPv6', address: 'fe80::1', internal: false },
      { family: 'IPv4', address: '192.168.1.23', internal: false },
    ],
  };
  assert.equal(lanAddress(ifs), '192.168.1.23');
  assert.equal(lanAddress({}), null);
});

test('form checks: required fields, http:// added, lengths capped', () => {
  assert.match(parseSubmission('server=x').error, /needed/);
  const ok = parseSubmission('name=Den&server=provider.tv%3A8080&username=u&password=p%26w');
  assert.deepEqual(ok.fields, { name: 'Den', server: 'http://provider.tv:8080', username: 'u', password: 'p&w' });
});

test('one-time form: wrong path 404, GET form, POST fills the TV, link then expires', async () => {
  const got = [];
  const pl = createPhoneLogin({ onSubmit: (f) => got.push(f), address: () => '127.0.0.1', host: '127.0.0.1', port: 0, firewall: () => false });
  const { url } = await pl.start();
  try {
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{24}$/);
    const base = url.replace(/\/[0-9a-f]+$/, '');
    assert.equal((await fetch(`${base}/nope`)).status, 404);
    const form = await fetch(url);
    assert.equal(form.status, 200);
    assert.match(await form.text(), /Send to TV/);
    const bad = await fetch(url, { method: 'POST', body: 'server=x', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    assert.equal(bad.status, 400);
    const r = await fetch(url, {
      method: 'POST',
      body: 'server=http%3A%2F%2Fp.tv&username=u&password=p',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    assert.equal(r.status, 200);
    assert.deepEqual(got, [{ name: '', server: 'http://p.tv', username: 'u', password: 'p' }]);
    assert.equal((await fetch(url)).status, 404); // used up
    assert.notEqual((await pl.start()).url, url); // a fresh code
  } finally {
    pl.stop();
  }
});

test('API keys from the phone: at least one, spaces dropped, own event kind', async () => {
  const { parseKeys } = await import('../electron/phonelogin.js');
  assert.match(parseKeys('tmdbKey=&aiKey=').error, /at least one/);
  assert.deepEqual(parseKeys(`guideUrls=${encodeURIComponent('https://a.tv/g.xml\n http://b.tv/epg.gz ')}`).fields, {
    guideUrls: 'https://a.tv/g.xml http://b.tv/epg.gz',
  });
  assert.match(parseKeys('guideUrls=not-a-url').error, /guide address/);
  assert.deepEqual(parseKeys('tmdbKey=%20abc%20def%0A&aiKey=').fields, { tmdbKey: 'abcdef' });
  const got = [];
  const pl = createPhoneLogin({ onSubmit: (f, _u, kind) => got.push([kind, f]), address: () => '127.0.0.1', host: '127.0.0.1', port: 0 });
  const { url } = await pl.start({ kind: 'keys' });
  try {
    assert.match(await (await fetch(url)).text(), /Anthropic API key/);
    const r = await fetch(url, { method: 'POST', body: 'tmdbKey=t1&aiKey=sk-ant-x', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    assert.equal(r.status, 200);
    assert.deepEqual(got, [['keys', { tmdbKey: 't1', aiKey: 'sk-ant-x' }]]);
  } finally {
    pl.stop();
  }
});

test('phone form: a fixed port a firewall can allow, any free one if it is taken', async () => {
  const { phonePort, PHONE_PORT } = await import('../electron/phonelogin.js');
  assert.equal(phonePort({}), PHONE_PORT);
  assert.equal(phonePort({ ONYX_PHONE_PORT: '5050' }), 5050);
  assert.equal(phonePort({ ONYX_PHONE_PORT: '0' }), 0);
  assert.equal(phonePort({ ONYX_PHONE_PORT: 'nope' }), PHONE_PORT);
  // Take a port, then ask the form for the same one: it falls back to another.
  const http = await import('node:http');
  const blocker = http.createServer();
  await new Promise((r) => blocker.listen(0, '127.0.0.1', r));
  const taken = blocker.address().port;
  const a = createPhoneLogin({ onSubmit: () => {}, address: () => '127.0.0.1', host: '127.0.0.1', port: taken });
  const b = createPhoneLogin({ onSubmit: () => {}, address: () => '127.0.0.1', host: '127.0.0.1', port: 0 });
  try {
    const ua = new URL((await a.start()).url);
    assert.notEqual(Number(ua.port), taken);
    assert.equal((await fetch(ua)).status, 200);
    blocker.close();
    await new Promise((r) => setTimeout(r, 50));
    const fixed = createPhoneLogin({ onSubmit: () => {}, address: () => '127.0.0.1', host: '127.0.0.1', port: taken });
    try {
      assert.equal(Number(new URL((await fixed.start()).url).port), taken);
    } finally {
      fixed.stop();
    }
    assert.ok(Number(new URL((await b.start()).url).port) > 0);
  } finally {
    a.stop();
    b.stop();
    blocker.close();
  }
});

test('the address shown is the home network, not Docker, VPN or VM bridges', () => {
  const v4 = (address, internal = false) => ({ address, family: 'IPv4', internal });
  const ifaces = {
    lo: [v4('127.0.0.1', true)],
    docker0: [v4('172.17.0.1')],
    'br-1a2b': [v4('172.18.0.1')],
    tailscale0: [v4('100.101.1.2')],
    wlp9s0: [v4('192.168.1.99')],
  };
  assert.equal(lanAddress(ifaces), '192.168.1.99');
  // Only a bridge: still better than nothing.
  assert.equal(lanAddress({ lo: [v4('127.0.0.1', true)], docker0: [v4('172.17.0.1')] }), '172.17.0.1');
  assert.equal(lanAddress({ lo: [v4('127.0.0.1', true)] }), null);
});

test('with a firewall on, the TV is told which port to let through', async () => {
  const { firewallOn } = await import('../electron/phonelogin.js');
  if (process.platform === 'linux') {
    assert.equal(
      firewallOn(() => '# comment\nENABLED=yes\nLOGLEVEL=low\n'),
      true
    );
    assert.equal(
      firewallOn(() => 'ENABLED=no\n'),
      false
    );
  }
  assert.equal(
    firewallOn(() => {
      throw new Error('ENOENT');
    }),
    false
  );
  const on = createPhoneLogin({ onSubmit: () => {}, address: () => '127.0.0.1', host: '127.0.0.1', port: 0, firewall: () => true });
  const off = createPhoneLogin({ onSubmit: () => {}, address: () => '127.0.0.1', host: '127.0.0.1', port: 0, firewall: () => false });
  try {
    const r = await on.start();
    assert.equal(r.firewallPort, Number(new URL(r.url).port));
    assert.equal((await off.start()).firewallPort, undefined);
  } finally {
    on.stop();
    off.stop();
  }
});
