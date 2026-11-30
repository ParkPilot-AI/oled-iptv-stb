import test from 'node:test';
import assert from 'node:assert/strict';
import { runHealthChecks } from '../electron/health.js';

const VAINFO =
  'vainfo: Driver version: Intel iHD driver for Intel(R) Gen Graphics - 25.1.0\n      VAProfileH264Main               : VAEntrypointVLD\n      VAProfileHEVCMain               : VAEntrypointVLD\n';
function deps(over = {}) {
  const out = {
    vainfo: { code: 0, stdout: VAINFO },
    'timedatectl show -p NTPSynchronized --value': { code: 0, stdout: 'yes\n' },
    'swapon --show=NAME --noheadings': { code: 0, stdout: '/dev/zram0\n' },
    ...over.out,
  };
  return {
    exec: async (cmd, args = []) => {
      const k = [cmd, ...args].join(' ');
      const r = out[k] ?? out[cmd];
      if (r === undefined || r === 'ENOENT') throw new Error('ENOENT');
      return r;
    },
    exists: (p) => !(over.missing || []).includes(p),
    canReadWrite: () => over.gpu !== false,
    listDir: () => ['card1', 'renderD128'],
    freeBytes: () => over.free ?? 40 * 1024 ** 3,
    secureStorage: async () => false,
    bluetooth: async () => ({ adapter: true }),
    resolve: async () => true,
    tool: (n) => `/usr/bin/${n}`,
    kernel: '6.18.1-arch1-1',
  };
}
const byId = (r) => Object.fromEntries(r.checks.map((c) => [c.id, c]));

test('a healthy box: everything ok, keyring and Bluetooth are information only', async () => {
  const r = await runHealthChecks(deps());
  const c = byId(r);
  assert.equal(r.problems, 0);
  assert.equal(c.vaapi.detail, 'Intel iHD driver for Intel(R) Gen Graphics - 25.1.0 · H.264 + HEVC');
  assert.ok(!c.sound); // no pactl: no sound check
  assert.equal(c.keyring.status, 'info');
  assert.ok(!c.reboot);
});

test('today’s failures are spotted with the right fix', async () => {
  const r = await runHealthChecks(
    deps({
      gpu: false,
      out: {
        'swapon --show=NAME --noheadings': { code: 0, stdout: '' },
      },
      missing: ['/usr/lib/modules/6.18.1-arch1-1', '/etc/systemd/zram-generator.conf'],
      free: 0.5 * 1024 ** 3,
    })
  );
  const c = byId(r);
  assert.deepEqual([c.gpu.status, c.gpu.fix], ['fail', 'repair']);
  // Repaired but not restarted yet: the group is there on disk.
  const r2 = await runHealthChecks({ ...deps({ gpu: false, out: { 'id -nG tv': { code: 0, stdout: 'tv wheel video render audio input\n' } } }), user: 'tv' });
  assert.equal(byId(r2).gpu.fix, 'reboot');
  assert.deepEqual([c.zram.status, c.zram.fix], ['warn', 'repair']);
  assert.equal(c.disk.status, 'fail');
  assert.equal(c.reboot.fix, 'reboot');
});

test('missing tools are warnings, not crashes', async () => {
  const r = await runHealthChecks(deps({ out: { vainfo: 'ENOENT' } }));
  const c = byId(r);
  assert.equal(c.vaapi.status, 'warn');
  // The GeForce NOW app's checks are gone with the app.
  assert.ok(!c.vulkan && !c.portal && !c.links && !c.games);
});

test('Beelink EQ14: AV1 decoding and HDMI sound (SOF) are checked', async () => {
  const sinks = (names) => ({ code: 0, stdout: JSON.stringify(names.map((n) => ({ name: n, description: n }))) });
  const va = { code: 0, stdout: VAINFO + '      VAProfileAV1Profile0            : VAEntrypointVLD\n' };
  const ok = byId(
    await runHealthChecks(
      deps({
        out: { vainfo: va, pactl: sinks(['alsa_output.x.HiFi__HDMI1__sink', 'alsa_output.x.HiFi__HDMI2__sink', 'alsa_output.x.HiFi__Headphones__sink']) },
      })
    )
  );
  assert.match(ok.vaapi.detail, /H\.264 \+ HEVC \+ AV1$/);
  assert.deepEqual([ok.sound.status, ok.sound.detail], ['ok', '2 HDMI outputs ready.']);
  const none = byId(await runHealthChecks(deps({ out: { pactl: sinks(['auto_null']) } })));
  assert.deepEqual([none.sound.status, none.sound.fix], ['fail', 'repair']);
});
