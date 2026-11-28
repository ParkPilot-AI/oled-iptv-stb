// Box health check (Settings → System → Box health): the things that have gone
// wrong on real boxes, each with a plain-English result and what fixes it.
// Electron-free: commands and files come in as dependencies (unit-tested).
//
// status: 'ok' | 'warn' | 'fail' | 'info'; fix: 'repair' (stb-update provision),
// 'reboot', or a sentence for the person.

const has = (s, re) => re.test(String(s || ''));

/**
 * deps: {
 *   exec(cmd, args, opts?) → Promise<{ code, stdout }>, exists(path) → bool,
 *   canReadWrite(path) → bool, listDir(path) → string[], freeBytes(path) → number,
 *   secureStorage() → Promise<bool>, bluetooth() → Promise<{adapter, reason}>,
 *   games() → Promise<{installed}>, resolve(host) → Promise<bool>, kernel: string,
 *   tool(name) → path|null, user: string,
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

  // 1. Graphics chip access (GPU drawing, hardware video, GeForce NOW).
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

  // 2. Hardware video decoding for mpv (VA-API).
  const va = await safe(() => d.exec('vainfo', [], { timeout: 8000 }));
  if (!va) add('vaapi', 'Hardware video decoding', 'warn', 'Couldn’t run vainfo (libva-utils).', 'repair');
  else if (va.code === 0 && has(va.stdout, /VAProfileH264|VAProfileHEVC/)) {
    const drv = /Driver version:\s*(.+)/.exec(va.stdout)?.[1]?.trim();
    const hevc = has(va.stdout, /VAProfileHEVCMain(?:10)?\s*:\s*VAEntrypointVLD/);
    add('vaapi', 'Hardware video decoding', 'ok', `${drv || 'VA-API'}${hevc ? ' · H.264 + HEVC' : ' · H.264'}`);
  } else
    add(
      'vaapi',
      'Hardware video decoding',
      'fail',
      'VA-API isn’t working: films and channels are decoded on the processor (hotter, can stutter at 4K).',
      'repair'
    );

  // 3. Vulkan video decoding (needed by GeForce NOW on Linux).
  const vk = await safe(() => d.exec('vulkaninfo', [], { timeout: 15000, maxBuffer: 64 * 1024 * 1024 }));
  if (!vk) add('vulkan', 'Game streaming decoder', 'warn', 'Couldn’t run vulkaninfo (vulkan-tools).', 'repair');
  else {
    const h264 = has(vk.stdout, /VK_KHR_video_decode_h264/);
    const h265 = has(vk.stdout, /VK_KHR_video_decode_h265/);
    if (h264 || h265)
      add('vulkan', 'Game streaming decoder', 'ok', `Vulkan video: ${[h264 && 'H.264', h265 && 'H.265'].filter(Boolean).join(' + ')} (needed by GeForce NOW).`);
    else
      add(
        'vulkan',
        'Game streaming decoder',
        'fail',
        'The graphics driver offers no Vulkan video decoding, which GeForce NOW needs to stream games.',
        'This graphics chip or driver may be too old for the GeForce NOW app.'
      );
  }

  // 4. Desktop portal can reach the screen (GeForce NOW sign-in links).
  const env = await safe(() => d.exec('systemctl', ['--user', 'show-environment']));
  const failed = await safe(() => d.exec('systemctl', ['--user', 'is-failed', 'xdg-desktop-portal-gtk.service']));
  if (!env) add('portal', 'Sign-in link hand-off', 'warn', 'Couldn’t read the session environment.');
  else if (!has(env.stdout, /^DISPLAY=/m) || failed?.stdout?.trim() === 'failed')
    add('portal', 'Sign-in link hand-off', 'fail', 'Background services can’t reach the TV screen, so GeForce NOW’s Log in does nothing.', 'repair');
  else add('portal', 'Sign-in link hand-off', 'ok', 'Web sign-in pages open in ONYX.');

  // 5. Web links open in ONYX (the box has no browser).
  const mime = await safe(() => d.exec('gio', ['mime', 'x-scheme-handler/https']));
  if (!d.exists('/usr/local/bin/onyx-open-url') || !has(mime?.stdout, /onyx-browser\.desktop/))
    add('links', 'Web links', 'fail', 'Web links aren’t set to open in ONYX.', 'repair');
  else add('links', 'Web links', 'ok', 'Open in ONYX’s sign-in window.');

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
      'Settings → Library → Clear cache, or remove GeForce NOW.'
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

  // 14. GeForce NOW.
  const g = await safe(() => d.games());
  if (g) add('games', 'GeForce NOW', 'info', g.installed ? `Installed${g.version ? ` (${g.version})` : ''}.` : 'Not installed (Games → Install GeForce NOW).');

  return { checks, problems: checks.filter((c) => c.status === 'fail' || c.status === 'warn').length, at: Date.now() };
}
