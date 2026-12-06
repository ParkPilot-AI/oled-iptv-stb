// Box health check (Settings → System → Box health): the things that have gone
// wrong on real boxes, each with a plain-English result and what fixes it.
// Electron-free: commands and files come in as dependencies (unit-tested).
//
// status: 'ok' | 'warn' | 'fail' | 'info'; fix: 'repair' (stb-update provision),
// 'reboot', or a sentence for the person.

import { parseKscreen, modeForDesktop, readEdid, hdrBlame } from './kscreen.js';

const has = (s, re) => re.test(String(s || ''));

/**
 * deps: {
 *   exec(cmd, args, opts?) → Promise<{ code, stdout }>, exists(path) → bool,
 *   canReadWrite(path) → bool, listDir(path) → string[], freeBytes(path) → number,
 *   secureStorage() → Promise<bool>, bluetooth() → Promise<{adapter, reason}>,
 *   resolve(host) → Promise<bool>, kernel: string,
 *   tool(name) → path|null, user: string,
 *   hdrSetting: 'always' | 'auto' | 'off' (Settings → Picture → HDR on the TV),
 *   edid(name) → Buffer|null (the TV's EDID; default: sysfs),
 * }
 */
export async function runHealthChecks(d) {
  const checks = [];
  const add = (id, label, status, detail, fix) => checks.push({ id, label, status, detail, ...(fix ? { fix } : {}) });
  const safe = async (fn) => {
    try {
      return await fn();
    } catch {
      return null;
    }
  };

  // 1. Graphics chip access (GPU drawing, hardware video).
  const nodes = (d.listDir('/dev/dri') || []).filter((n) => n.startsWith('renderD'));
  if (!nodes.length) add('gpu', 'Graphics chip', 'fail', 'No graphics device found (/dev/dri/renderD*).', 'Check the BIOS has the built-in graphics enabled.');
  else if (!nodes.some((n) => d.canReadWrite(`/dev/dri/${n}`))) {
    // Already in the 'render' group on disk? Then only a restart (new login) is missing.
    const groups = d.user ? await safe(() => d.exec('id', ['-nG', d.user])) : null;
    const pending = /(^|\s)render(\s|$)/.test(groups?.stdout || '');
    add(
      'gpu',
      'Graphics chip',
      'fail',
      'ONYX isn’t allowed to use the graphics chip, so apps fall back to slow software drawing.',
      pending ? 'reboot' : 'repair'
    );
  } else add('gpu', 'Graphics chip', 'ok', 'Apps can use the graphics chip.');

  // 2. Hardware video decoding for mpv and Chromium (VA-API).
  const va = await safe(() => d.exec('vainfo', [], { timeout: 8000 }));
  if (!va) add('vaapi', 'Hardware video decoding', 'warn', 'Couldn’t run vainfo (libva-utils).', 'repair');
  else if (va.code === 0 && has(va.stdout, /VAProfileH264|VAProfileHEVC/)) {
    const drv = /Driver version:\s*(.+)/.exec(va.stdout)?.[1]?.trim();
    const hevc = has(va.stdout, /VAProfileHEVCMain\s*:\s*VAEntrypointVLD/);
    // 4K HDR films are HEVC 10-bit: without it they're decoded on the processor.
    const hevc10 = has(va.stdout, /VAProfileHEVCMain10\s*:\s*VAEntrypointVLD/);
    const av1 = has(va.stdout, /VAProfileAV1Profile0\s*:\s*VAEntrypointVLD/);
    const what = `${drv || 'VA-API'} · H.264${hevc10 ? ' + HEVC 10-bit' : hevc ? ' + HEVC' : ''}${av1 ? ' + AV1' : ''}`;
    if (hevc && !hevc10) add('vaapi', 'Hardware video decoding', 'warn', `${what}. No HEVC 10-bit: 4K HDR films are decoded on the processor and can stutter.`);
    else add('vaapi', 'Hardware video decoding', 'ok', what);
  } else
    add(
      'vaapi',
      'Hardware video decoding',
      'fail',
      'VA-API isn’t working: films and channels are decoded on the processor (hotter, can stutter at 4K).',
      'repair'
    );

  // 2b. The picture: 4K at 60 Hz, and HDR as set (KWin, via kscreen-doctor).
  const ks = await safe(() => d.exec('kscreen-doctor', ['-j'], { timeout: 8000 }));
  const tv = ks?.code === 0 ? parseKscreen(ks.stdout) : null;
  if (tv?.current) {
    const c = tv.current;
    const what = `${c.w}×${c.h} · ${Math.round(c.rate)} Hz · HDR ${tv.hdr ? 'on' : 'off'}`;
    const better = modeForDesktop(tv);
    const want = d.hdrSetting || 'always';
    if (better) add('picture', 'Picture', 'warn', `${what}. The TV can do ${better.w}×${better.h} at ${Math.round(better.rate)} Hz.`, 'reboot');
    else if (want !== 'off' && !tv.hdrCapable) {
      const why = hdrBlame((d.edid || readEdid)(tv.name));
      add(
        'picture',
        'Picture',
        'warn',
        `${what}. ${
          why === 'tv'
            ? 'The TV isn’t offering HDR on this input: turn on HDMI HDR (or Enhanced format) for this HDMI input in the TV’s settings.'
            : 'HDR isn’t available on this connection: try another HDMI cable (Premium High Speed) or HDMI input.'
        }`
      );
    } else if (want === 'always' && !tv.hdr) add('picture', 'Picture', 'warn', `${what}. HDR is set to Always on but the TV isn’t in HDR.`, 'reboot');
    else add('picture', 'Picture', 'ok', what);
  }

  // 5b. Sound to the TV: an HDMI output (the Radeon's HDMI audio).
  const snd = await safe(() => d.exec('pactl', ['--format=json', 'list', 'sinks'], { timeout: 5000 }));
  if (snd && snd.code === 0) {
    let sinks = [];
    try {
      sinks = JSON.parse(snd.stdout || '[]');
    } catch {}
    const hdmi = sinks.filter((s) => /hdmi|displayport/i.test(`${s.name} ${s.description}`));
    if (hdmi.length) add('sound', 'Sound over HDMI', 'ok', `${hdmi.length > 1 ? `${hdmi.length} HDMI outputs` : 'HDMI output'} ready.`);
    else
      add(
        'sound',
        'Sound over HDMI',
        'fail',
        sinks.length ? 'No HDMI sound output — only other outputs were found.' : 'No sound outputs at all (the audio driver’s firmware may be missing).',
        'repair'
      );
  }

  // 6. Saved passwords encrypted (OS keyring).
  if (await safe(() => d.secureStorage())) add('keyring', 'Password storage', 'ok', 'Encrypted with the system keyring.');
  else add('keyring', 'Password storage', 'info', 'No system keyring: playlist passwords are stored obfuscated, not encrypted. Fine on a box only you use.');

  // 7. Bluetooth adapter.
  const bt = await safe(() => d.bluetooth());
  if (bt?.adapter) add('bluetooth', 'Bluetooth', 'ok', 'Adapter ready for controllers.');
  else add('bluetooth', 'Bluetooth', 'info', 'No Bluetooth adapter: plug in a USB adapter to pair controllers (USB controllers work anyway).');

  // 8. Clock (TLS, guide times).
  const ntp = await safe(() => d.exec('timedatectl', ['show', '-p', 'NTPSynchronized', '--value']));
  if (ntp?.stdout?.trim() === 'yes') add('clock', 'Clock', 'ok', 'Set from the internet.');
  else
    add(
      'clock',
      'Clock',
      'warn',
      'Not synchronised yet — guide times and secure connections need the right time.',
      'Check the network; it syncs on its own once online.'
    );

  // 9. Disk space.
  const free = d.freeBytes('/');
  const gb = free / 1024 ** 3;
  if (!(free > 0)) add('disk', 'Storage', 'warn', 'Couldn’t read free space.');
  else if (gb < 1)
    add(
      'disk',
      'Storage',
      'fail',
      `Only ${gb.toFixed(1)} GB free — updates and the TV guide may fail.`,
      'Settings → Library → Clear cache.'
    );
  else if (gb < 4) add('disk', 'Storage', 'warn', `${gb.toFixed(1)} GB free.`);
  else add('disk', 'Storage', 'ok', `${gb.toFixed(0)} GB free.`);

  // 10. Compressed RAM swap.
  const sw = await safe(() => d.exec('swapon', ['--show=NAME', '--noheadings']));
  if (has(sw?.stdout, /zram/)) add('zram', 'Memory', 'ok', 'Compressed swap in RAM is on.');
  else
    add(
      'zram',
      'Memory',
      'warn',
      'Compressed swap isn’t on yet (needs the latest update, then a restart).',
      d.exists('/etc/systemd/zram-generator.conf') ? 'reboot' : 'repair'
    );

  // 11. Internet.
  if (await safe(() => d.resolve('github.com'))) add('network', 'Internet', 'ok', 'Online.');
  else add('network', 'Internet', 'fail', 'Can’t reach the internet (DNS).', 'Settings → System → Wi-Fi.');

  // 12. Players.
  const mpv = d.tool('mpv');
  const ytdlp = d.tool('yt-dlp');
  add(
    'players',
    'Video player',
    mpv ? 'ok' : 'fail',
    mpv ? `mpv${ytdlp ? ' · yt-dlp for trailers' : ' (yt-dlp missing: no trailers)'}` : 'mpv is missing.',
    mpv ? undefined : 'repair'
  );

  // 13. Waiting for a restart (new kernel installed).
  if (d.kernel && !d.exists(`/usr/lib/modules/${d.kernel}`)) add('reboot', 'Restart needed', 'warn', 'A system update installed a new kernel.', 'reboot');

  return { checks, problems: checks.filter((c) => c.status === 'fail' || c.status === 'warn').length, at: Date.now() };
}
