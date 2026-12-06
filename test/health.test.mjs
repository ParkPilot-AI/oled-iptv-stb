import test from 'node:test';
import assert from 'node:assert/strict';
import { runHealthChecks } from '../electron/health.js';

const VAINFO =
  'vainfo: Driver version: Mesa Gallium driver 26.2.6 for AMD Radeon 780M Graphics (radeonsi, phoenix)\n      VAProfileH264Main               : VAEntrypointVLD\n      VAProfileHEVCMain               : VAEntrypointVLD\n      VAProfileHEVCMain10             : VAEntrypointVLD\n';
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
  assert.equal(c.vaapi.detail, 'Mesa Gallium driver 26.2.6 for AMD Radeon 780M Graphics (radeonsi, phoenix) · H.264 + HEVC 10-bit');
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
  // The old game-streaming checks are gone.
  assert.ok(!c.vulkan && !c.portal && !c.links && !c.games);
});

test('AV1 decoding and HDMI sound are checked', async () => {
  const sinks = (names) => ({ code: 0, stdout: JSON.stringify(names.map((n) => ({ name: n, description: n }))) });
  const va = { code: 0, stdout: VAINFO + '      VAProfileAV1Profile0            : VAEntrypointVLD\n' };
  const ok = byId(
    await runHealthChecks(
      deps({
        out: { vainfo: va, pactl: sinks(['alsa_output.x.HiFi__HDMI1__sink', 'alsa_output.x.HiFi__HDMI2__sink', 'alsa_output.x.HiFi__Headphones__sink']) },
      })
    )
  );
  assert.match(ok.vaapi.detail, /H\.264 \+ HEVC 10-bit \+ AV1$/);
  assert.deepEqual([ok.sound.status, ok.sound.detail], ['ok', '2 HDMI outputs ready.']);
  const none = byId(await runHealthChecks(deps({ out: { pactl: sinks(['auto_null']) } })));
  assert.deepEqual([none.sound.status, none.sound.fix], ['fail', 'repair']);
});

test('no HEVC 10-bit decoding (e.g. Intel HD 530): a warning about 4K HDR films', async () => {
  const va = { code: 0, stdout: VAINFO.replace(/.*HEVCMain10.*\n/, '') };
  const c = byId(await runHealthChecks(deps({ out: { vainfo: va } })));
  assert.equal(c.vaapi.status, 'warn');
  assert.match(c.vaapi.detail, /No HEVC 10-bit/);
});

test('picture: 4K at 60 Hz with HDR as set', async () => {
  const mode = (id, w, h, refreshRate) => ({ id: String(id), size: { width: w, height: h }, refreshRate });
  const out = (o) => ({
    code: 0,
    stdout: JSON.stringify({
      outputs: [
        { name: 'HDMI-A-1', enabled: true, currentModeId: '1', modes: [mode(1, 3840, 2160, 60), mode(2, 3840, 2160, 30), mode(3, 1920, 1080, 60)], ...o },
      ],
    }),
  });
  const check = async (o, extra = {}) => byId(await runHealthChecks({ ...deps({ out: { 'kscreen-doctor -j': out(o) } }), ...extra })).picture;
  assert.deepEqual(await check({ hdr: true }).then((p) => [p.status, p.detail]), ['ok', '3840×2160 · 60 Hz · HDR on']);
  const at30 = await check({ hdr: true, currentModeId: '2' });
  assert.equal(at30.status, 'warn');
  assert.match(at30.detail, /can do 3840×2160 at 60 Hz/);
  assert.equal((await check({ hdr: false })).status, 'warn'); // Always on, but SDR
  assert.equal((await check({ hdr: false }, { hdrSetting: 'auto' })).status, 'ok'); // HDR films only
  const noHdr = await check({}, { edid: () => null }); // no 'hdr' key: KWin can't do HDR here
  assert.equal(noHdr.status, 'warn');
  assert.match(noHdr.detail, /HDMI cable/);
  assert.ok(!byId(await runHealthChecks(deps())).picture); // no kscreen-doctor: no check
});
