// Exercises stb/…/stb-update against a fake GitHub API and fake pacman tools.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync, spawn } from 'node:child_process';

const SCRIPT = path.resolve('stb/overlay/airootfs/root/stb-files/stb-update');
const have = (c) => spawnSync('sh', ['-c', `command -v ${c}`]).status === 0;
const skip = !['jq', 'zstd', 'curl', 'flock', 'bash'].every(have) || process.platform !== 'linux';

function setup({ latest = '2026.11.27-new', corrupt = false, withApp = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stbupd-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const fake = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  // pacman: -T lists packages not in $dir/installed; -S adds them; everything is logged.
  fs.writeFileSync(path.join(dir, 'installed'), 'base\nlinux\nmpv\n');
  fake(
    'pacman',
    `echo "pacman $*" >> "${dir}/calls"
case "$1" in
  -T) shift; miss=0; for p in "$@"; do grep -qx "$p" "${dir}/installed" || { echo "$p"; miss=1; }; done; [ $miss = 0 ] || exit 127 ;;
  -S*) for p in "$@"; do case "$p" in -*) ;; *) echo "$p" >> "${dir}/installed" ;; esac; done ;;
  -Q) grep -qx "$2" "${dir}/installed" ;;
  -R*) for p in "$@"; do case "$p" in -*) ;; *) grep -vx "$p" "${dir}/installed" > "${dir}/installed.new"; mv "${dir}/installed.new" "${dir}/installed" ;; esac; done ;;
esac`
  );
  fake('checkupdates', `printf 'linux 6.1 -> 6.2\\nmpv 0.38 -> 0.39\\nmesa 1 -> 2\\n'`);
  fake('paccache', 'true');
  // systemctl: a unit is enabled/active once 'enable --now <unit>' ran.
  fake(
    'systemctl',
    `echo "systemctl $*" >> "${dir}/calls"
unit=""; for a in "$@"; do case "$a" in -*) ;; *) unit="$a" ;; esac; done
case "$1" in
  is-enabled|is-active) [ -f "${dir}/on-$unit" ] ;;
  enable) touch "${dir}/on-$unit" ;;
esac`
  );
  fake('runuser', `echo "runuser $*" >> "${dir}/calls"`);
  fake('sudo', 'exec "$@"');

  // Installed app + new build tarball
  const app = path.join(dir, 'opt', 'oled-iptv');
  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(app, 'stb-version.txt'), '2026.11.01-old\n');
  fs.writeFileSync(path.join(app, 'oled-iptv-player'), 'old', { mode: 0o755 });
  const build = path.join(dir, 'build');
  fs.mkdirSync(build);
  fs.writeFileSync(path.join(build, 'oled-iptv-player'), '#!/bin/sh\necho new', { mode: 0o755 });
  fs.writeFileSync(path.join(build, 'chrome-sandbox'), 'x');
  fs.writeFileSync(path.join(build, 'stb-version.txt'), `${latest}\n`);
  fs.mkdirSync(path.join(build, 'stb-system'));
  // The "new" helper is the real script plus a marker, so a run that hands over to it works.
  fs.writeFileSync(path.join(build, 'stb-system', 'stb-update'), fs.readFileSync(SCRIPT, 'utf8') + '\n# new helper\n', { mode: 0o755 });
  fs.writeFileSync(path.join(build, 'stb-system', 'nm-stb.conf'), '[device]\n');
  fs.writeFileSync(
    path.join(build, 'stb-system', 'packages.txt'),
    '# Base\nbase linux   mpv\n\n# Bluetooth + game controllers\nbluez bluez-utils # comment after\nzram-generator\n'
  );
  fs.writeFileSync(path.join(build, 'stb-system', 'bluetooth-main.conf'), '[General]\nControllerMode = dual\n');
  fs.writeFileSync(path.join(build, 'stb-system', 'openbox-rc.xml'), '<openbox_config/>\n');
  fs.writeFileSync(path.join(build, 'stb-system', 'zram-generator.conf'), '[zram0]\n');
  const tarball = path.join(dir, 'app.tar.zst');
  execFileSync('tar', ['-C', build, '-I', 'zstd', '-cf', tarball, '.']);
  const tarBuf = fs.readFileSync(tarball);
  const sum = crypto
    .createHash('sha256')
    .update(corrupt ? Buffer.from('nope') : tarBuf)
    .digest('hex');
  const assets = {
    1: ['app-version.txt', Buffer.from(`${latest}\n`)],
    2: ['oled-iptv-app.tar.zst', tarBuf],
    3: ['SHA256SUMS', Buffer.from(`${sum}  oled-iptv-app.tar.zst\n`)],
  };
  if (!withApp) delete assets[2];
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url, auth: req.headers.authorization });
    if (req.url === '/repos/me/box/releases/latest') {
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ tag_name: 'x', assets: Object.entries(assets).map(([id, [name]]) => ({ id: Number(id), name })) }));
    }
    const m = /^\/repos\/me\/box\/releases\/assets\/(\d+)$/.exec(req.url);
    if (m && assets[m[1]]) return res.end(assets[m[1]][1]);
    res.statusCode = 404;
    res.end();
  });
  const conf = path.join(dir, 'update.conf');
  return new Promise((resolve) =>
    server.listen(0, () => {
      const env = {
        ...process.env,
        STB_PATH_PREFIX: bin,
        STB_APP_DIR: app,
        STB_GITHUB_API: `http://127.0.0.1:${server.address().port}`,
        STB_UPDATE_LOG: path.join(dir, 'update.log'),
        STB_LOCK: path.join(dir, 'lock'),
        STB_ROOT: path.join(dir, 'root'),
      };
      fs.writeFileSync(conf, 'REPO="me/box"\nGITHUB_TOKEN="tok123"\n');
      // The script reads /etc/stb/update.conf; point it at ours by rewriting the path in a copy.
      const script = path.join(dir, 'stb-update');
      fs.writeFileSync(script, fs.readFileSync(SCRIPT, 'utf8').replace('CONF=/etc/stb/update.conf', `CONF=${conf}`), { mode: 0o755 });
      resolve({ dir, app, env, script, seen, close: () => server.close() });
    })
  );
}

// Async spawn: the fake GitHub server lives in this process, so we must not block the event loop.
const run = (ctx, arg) =>
  new Promise((resolve) => {
    const p = spawn('bash', [ctx.script, arg], { env: ctx.env });
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (d) => (stdout += d));
    p.stderr.on('data', (d) => (stderr += d));
    p.on('close', (status) => resolve({ status, stdout, stderr }));
  });

test('check reports pending packages and versions', { skip }, async () => {
  const ctx = await setup();
  const r = await run(ctx, 'check');
  ctx.close();
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { system: 3, appInstalled: '2026.11.01-old', appLatest: '2026.11.27-new', repo: 'me/box', hasToken: true });
  assert.ok(
    ctx.seen.every((s) => s.auth === 'Bearer tok123'),
    'token sent to GitHub'
  );
});

test('run updates packages, swaps the app atomically and reports', { skip }, async () => {
  const ctx = await setup();
  const r = await run(ctx, 'run');
  ctx.close();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const lines = r.stdout.split('\n').filter((l) => l.startsWith('@@ '));
  assert.ok(lines.includes('@@ APP_UPDATED 2026.11.27-new'), lines.join('\n'));
  assert.equal(lines.at(-1), '@@ DONE');
  const calls = fs.readFileSync(path.join(ctx.dir, 'calls'), 'utf8');
  assert.match(calls, /pacman -Sy --noconfirm --needed archlinux-keyring/);
  assert.match(calls, /pacman -Su --noconfirm/);
  assert.equal(fs.readFileSync(path.join(ctx.app, 'stb-version.txt'), 'utf8').trim(), '2026.11.27-new');
  assert.equal(fs.readFileSync(path.join(ctx.app + '.old', 'stb-version.txt'), 'utf8').trim(), '2026.11.01-old');
  assert.ok(fs.statSync(path.join(ctx.app, 'chrome-sandbox')).mode & 0o4000, 'setuid sandbox');
  // Box helpers shipped inside the app are installed too.
  assert.match(fs.readFileSync(path.join(ctx.dir, 'root/usr/local/sbin/stb-update'), 'utf8'), /new helper/);
  assert.ok(fs.statSync(path.join(ctx.dir, 'root/usr/local/sbin/stb-update')).mode & 0o100, 'helper executable');
  assert.ok(fs.existsSync(path.join(ctx.dir, 'root/etc/NetworkManager/conf.d/stb.conf')));
});

test('corrupt download is rejected and the old app is kept', { skip }, async () => {
  const ctx = await setup({ corrupt: true });
  const r = await run(ctx, 'run');
  ctx.close();
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /@@ ERROR App download is corrupt/);
  assert.equal(fs.readFileSync(path.join(ctx.app, 'stb-version.txt'), 'utf8').trim(), '2026.11.01-old');
});

test('already up to date → no swap', { skip }, async () => {
  const ctx = await setup({ latest: '2026.11.01-old' });
  const r = await run(ctx, 'run');
  ctx.close();
  assert.equal(r.status, 0);
  assert.match(r.stdout, /@@ STEP App is up to date/);
  assert.ok(!fs.existsSync(ctx.app + '.old'));
});

test('run installs packages added since the box was set up, enables Bluetooth, installs config', { skip }, async () => {
  const ctx = await setup();
  const r = await run(ctx, 'run');
  ctx.close();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const calls = fs.readFileSync(path.join(ctx.dir, 'calls'), 'utf8');
  // packages.txt parsed: comments, blank lines and trailing comments stripped
  assert.match(calls, /pacman -T base linux mpv bluez bluez-utils zram-generator\n/);
  assert.match(calls, /pacman -S --needed --noconfirm base linux mpv bluez bluez-utils zram-generator\n/);
  assert.match(r.stdout, /@@ STEP Installing 3 new package\(s\): bluez bluez-utils zram-generator/);
  assert.match(calls, /systemctl enable --now bluetooth.service/);
  assert.match(calls, /systemctl enable --now fstrim.timer/);
  assert.ok(fs.existsSync(path.join(ctx.dir, 'root/etc/systemd/zram-generator.conf')));
  assert.match(calls, /systemctl try-restart bluetooth.service/, 'BlueZ restarted because its config changed');
  assert.match(fs.readFileSync(path.join(ctx.dir, 'root/etc/bluetooth/main.conf'), 'utf8'), /ControllerMode = dual/);
  assert.ok(fs.existsSync(path.join(ctx.dir, 'root/home/tv/.config/openbox/rc.xml')));
  assert.match(calls, /runuser -u tv -- env DISPLAY=:0 openbox --reconfigure/);
});

test('provision is idempotent: a second run installs nothing and restarts nothing', { skip }, async () => {
  const ctx = await setup();
  // Put the new app (with stb-system) in place first, as the first update would.
  await run(ctx, 'run');
  fs.writeFileSync(path.join(ctx.dir, 'calls'), '');
  const r = await run(ctx, 'provision');
  ctx.close();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const calls = fs.readFileSync(path.join(ctx.dir, 'calls'), 'utf8');
  assert.match(calls, /pacman -T /);
  assert.doesNotMatch(calls, /pacman -S/, 'nothing missing → no install');
  assert.doesNotMatch(calls, /try-restart|enable --now|runuser/, 'nothing changed → nothing restarted');
  assert.equal(
    r.stdout
      .split('\n')
      .filter((l) => l.startsWith('@@ '))
      .at(-1),
    '@@ DONE'
  );
});

test('provision on a box upgraded by the old updater: syncs and installs what is missing', { skip }, async () => {
  const ctx = await setup();
  // Simulate the 1.1.0 updater: new app unpacked, but no provisioning done.
  execFileSync('tar', ['-C', ctx.app, '-I', 'zstd', '-xf', path.join(ctx.dir, 'app.tar.zst')]);
  const r = await run(ctx, 'provision');
  ctx.close();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const calls = fs.readFileSync(path.join(ctx.dir, 'calls'), 'utf8');
  assert.match(calls, /pacman -Syu --needed --noconfirm base linux mpv bluez/, 'never a partial upgrade');
  assert.match(calls, /systemctl enable --now bluetooth.service/);
});

test('provision retires the GeForce NOW app: its files and the packages only it needed', { skip }, async () => {
  const ctx = await setup();
  // A box set up with 1.2–1.4.3.
  fs.appendFileSync(path.join(ctx.dir, 'installed'), 'flatpak\nupower\nvulkan-tools\n');
  const root = path.join(ctx.dir, 'root');
  for (const f of [
    'usr/local/bin/onyx-open-url',
    'usr/local/bin/onyx-games-exit',
    'etc/xdg-desktop-portal/portals.conf',
    'home/tv/.local/share/applications/onyx-browser.desktop',
  ]) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), 'x');
  }
  fs.mkdirSync(path.join(root, 'home/tv/.config'), { recursive: true });
  fs.writeFileSync(path.join(root, 'home/tv/.config/mimeapps.list'), 'x-scheme-handler/https=onyx-browser.desktop\n');
  await run(ctx, 'run');
  ctx.close();
  const calls = fs.readFileSync(path.join(ctx.dir, 'calls'), 'utf8');
  assert.match(calls, /pacman -Rns --noconfirm flatpak vulkan-tools upower\n/);
  for (const f of [
    'usr/local/bin/onyx-open-url',
    'usr/local/bin/onyx-games-exit',
    'etc/xdg-desktop-portal/portals.conf',
    'home/tv/.local/share/applications/onyx-browser.desktop',
    'home/tv/.config/mimeapps.list',
  ]) {
    assert.ok(!fs.existsSync(path.join(root, f)), f);
  }
  // Second time: nothing left to remove.
  fs.writeFileSync(path.join(ctx.dir, 'calls'), '');
  const ctx2 = { ...ctx };
  const r = await run(ctx2, 'provision');
  assert.doesNotMatch(fs.readFileSync(path.join(ctx.dir, 'calls'), 'utf8'), /pacman -R/);
  assert.doesNotMatch(r.stdout, /Removing/);
});

test('session: chooses the display system for the next start (strict values only)', { skip }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stbsess-'));
  // Wayland's packages come from the app's stb-system/packages-wayland.txt, via a fake pacman.
  const app = path.join(root, 'app');
  fs.mkdirSync(path.join(app, 'stb-system'), { recursive: true });
  fs.writeFileSync(path.join(app, 'stb-system', 'packages-wayland.txt'), '# x\nkwin libkscreen\n');
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(
    path.join(bin, 'pacman'),
    `#!/bin/sh\necho "pacman $*" >> "${root}/calls"\ncase "$1" in -T) shift; for p in "$@"; do grep -qx "$p" "${root}/installed" 2>/dev/null || echo "$p"; done ;; -Su) shift; for p in "$@"; do case "$p" in -*) ;; *) echo "$p" >> "${root}/installed" ;; esac; done ;; esac\n`,
    { mode: 0o755 }
  );
  const env = {
    ...process.env,
    STB_ROOT: root,
    STB_APP_DIR: app,
    STB_PATH_PREFIX: bin,
    STB_LOCK: path.join(root, 'lock'),
    STB_UPDATE_LOG: path.join(root, 'log'),
  };
  const run = (...a) => spawnSync('bash', [SCRIPT, 'session', ...a], { env, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(run('status').stdout), { session: 'x11' });
  assert.deepEqual(JSON.parse(run('wayland').stdout), { ok: true, session: 'wayland' });
  assert.match(fs.readFileSync(path.join(root, 'calls'), 'utf8'), /pacman -Su --needed --noconfirm kwin libkscreen/);
  assert.deepEqual(JSON.parse(run('wayland').stdout), { ok: true, session: 'wayland' }); // already installed: no download
  assert.equal(fs.readFileSync(path.join(root, 'calls'), 'utf8').match(/-Su /g).length, 1);
  assert.equal(fs.readFileSync(path.join(root, 'etc/stb/session'), 'utf8'), 'wayland\n');
  assert.equal(fs.statSync(path.join(root, 'etc/stb/session')).mode & 0o777, 0o644); // the login shell reads it
  const bad = run('wayland; reboot');
  assert.equal(bad.status, 2);
  assert.equal(fs.readFileSync(path.join(root, 'etc/stb/session'), 'utf8'), 'wayland\n');
  run('x11');
  assert.deepEqual(JSON.parse(run('status').stdout), { session: 'x11' });
  // session-run: the same switch with progress lines for the Settings dialog.
  const live = (...a) => spawnSync('bash', [SCRIPT, 'session-run', ...a], { env, encoding: 'utf8' });
  const r = live('wayland');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /@@ STEP Switching to Wayland with HDR/);
  assert.match(r.stdout, /@@ REBOOT_REQUIRED/);
  assert.equal(fs.readFileSync(path.join(root, 'etc/stb/session'), 'utf8'), 'wayland\n');
  assert.equal(live('bogus').status, 2);
  assert.equal(live('x11').status, 0);
  assert.equal(fs.readFileSync(path.join(root, 'etc/stb/session'), 'utf8'), 'x11\n');
});

test('session-run wayland: installs the KWin fix while Arch ships kwin 6.8.3-3', { skip }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stbkwin-'));
  const app = path.join(root, 'app');
  fs.mkdirSync(path.join(app, 'stb-system'), { recursive: true });
  fs.writeFileSync(path.join(app, 'stb-system', 'packages-wayland.txt'), 'kwin\n');
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  const sh = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  // kwin is installed (nothing to download) at the version given in $root/kwin.
  sh('pacman', `echo "pacman $*" >> "${root}/calls"\ncase "$1" in -Q) echo "kwin $(cat ${root}/kwin)" ;; -U) echo 6.8.3-3.1 > ${root}/kwin ;; esac`);
  // GitHub: the release JSON, then the asset; fails when $root/offline exists.
  sh(
    'curl',
    `[ -e ${root}/offline ] && exit 22\necho "curl $*" >> "${root}/calls"\nout=""; while [ $# -gt 0 ]; do [ "$1" = -o ] && out=$2; shift; done\nif [ -n "$out" ]; then echo pkg > "$out"; else echo '{"assets":[{"name":"kwin-hotfix.pkg.tar.zst","id":7}]}'; fi`
  );
  sh('bsdtar', 'printf "pkgname = kwin\\npkgver = 6.8.3-3.1\\n"');
  const env = {
    ...process.env,
    STB_ROOT: root,
    STB_APP_DIR: app,
    STB_PATH_PREFIX: bin,
    STB_LOCK: path.join(root, 'lock'),
    STB_UPDATE_LOG: path.join(root, 'log'),
  };
  fs.mkdirSync(path.join(root, 'etc/stb'), { recursive: true });
  const live = () => spawnSync('bash', [SCRIPT, 'session-run', 'wayland'], { env, encoding: 'utf8' });
  const calls = () => fs.readFileSync(path.join(root, 'calls'), 'utf8');

  // Offline: refuse to switch (Wayland would only crash).
  fs.writeFileSync(path.join(root, 'kwin'), '6.8.3-3');
  fs.writeFileSync(path.join(root, 'offline'), '');
  let r = live();
  assert.equal(r.status, 1);
  assert.match(r.stdout, /@@ ERROR Couldn't install the KWin fix/);
  assert.ok(!fs.existsSync(path.join(root, 'etc/stb/session')));

  // Online: download, check, install, switch.
  fs.rmSync(path.join(root, 'offline'));
  r = live();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /@@ STEP Installing the KWin fix/);
  assert.match(calls(), /releases\/tags\/kwin-hotfix/);
  assert.match(calls(), /pacman -U --noconfirm .*kwin-hotfix\.pkg\.tar\.zst/);
  assert.equal(fs.readFileSync(path.join(root, 'etc/stb/session'), 'utf8'), 'wayland\n');

  // Already fixed (or Arch's 6.8.4): nothing to do.
  fs.writeFileSync(path.join(root, 'calls'), '');
  r = live();
  assert.equal(r.status, 0);
  assert.doesNotMatch(calls(), /pacman -U|curl/);
});
