import test from 'node:test';
import assert from 'node:assert/strict';
import { runHealthChecks } from '../electron/health.js';

const VAINFO =
  'vainfo: Driver version: Intel iHD driver for Intel(R) Gen Graphics - 25.1.0\n      VAProfileH264Main               : VAEntrypointVLD\n      VAProfileHEVCMain               : VAEntrypointVLD\n';
function deps(over = {}) {
  const out = {
    vainfo: { code: 0, stdout: VAINFO },
    vulkaninfo: { code: 0, stdout: 'VK_KHR_video_decode_h264 : extension revision 9\nVK_KHR_video_decode_h265 : extension revision 8' },
    'systemctl --user show-environment': { code: 0, stdout: 'HOME=/home/tv\nDISPLAY=:0\nXAUTHORITY=/home/tv/.Xauthority\n' },
    'systemctl --user is-failed xdg-desktop-portal-gtk.service': { code: 1, stdout: 'active\n' },
    'gio mime x-scheme-handler/https': { code: 0, stdout: 'Default application for “x-scheme-handler/https”: onyx-browser.desktop\n' },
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
    games: async () => ({ installed: true, version: '2.0.80' }),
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
  assert.match(c.vulkan.detail, /H\.264 \+ H\.265/);
  assert.equal(c.keyring.status, 'info');
  assert.ok(!c.reboot);
});

test('today’s failures are spotted with the right fix', async () => {
  const r = await runHealthChecks(
    deps({
      gpu: false,
      out: {
        vulkaninfo: { code: 0, stdout: 'VK_KHR_swapchain' },
        'systemctl --user show-environment': { code: 0, stdout: 'HOME=/home/tv\n' },
        'gio mime x-scheme-handler/https': { code: 0, stdout: 'No default applications' },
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
  assert.equal(c.vulkan.status, 'fail');
  assert.deepEqual([c.portal.status, c.portal.fix], ['fail', 'repair']);
  assert.equal(c.links.fix, 'repair');
  assert.deepEqual([c.zram.status, c.zram.fix], ['warn', 'repair']);
  assert.equal(c.disk.status, 'fail');
  assert.equal(c.reboot.fix, 'reboot');
});

test('missing tools are warnings, not crashes', async () => {
  const r = await runHealthChecks(deps({ out: { vainfo: 'ENOENT', vulkaninfo: 'ENOENT' } }));
  const c = byId(r);
  assert.equal(c.vaapi.status, 'warn');
  assert.equal(c.vulkan.status, 'warn');
});
