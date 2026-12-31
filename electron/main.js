// Electron main process: windows, IPC surface, lifecycle.
//
// Window model:
//   mainWin – opaque #000 UI (menus, guide, library). Hidden during playback.
//   mpv     – separate native fullscreen window rendering video (hardware decoded).
//   osdWin  – transparent, always-on-top, focus-holding overlay drawn above mpv
//             that receives every key press during playback.
import * as errorlog from './errorlog.js';
import { app, BrowserWindow, ipcMain, Menu, screen, powerSaveBlocker, shell } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as store from './store.js';
import * as catalog from './catalog.js';
import { authenticate, normalizeServer } from './xtream.js';
import { registerImageScheme, handleImageProtocol, pruneImageCache, clearImageCache } from './imageCache.js';
import { Player } from './player.js';
import * as ai from './ai.js';
import { getArtwork, testTmdbKey, clearArtworkCache, tmdb, artCacheGet, artCachePut } from './artwork.js';
import { createTrailers, trailerLoad } from './trailers.js';
import { resolveMpvBinary, resolveTool } from './mpv.js';
import * as audio from './audio.js';
import { userDataDir } from './paths.js';
import * as adult from './adult.js';
import { createBluetooth } from './bluetooth.js';
import { pipRect, mpvGeometry, holeFor, videoMargins } from './pip.js';
import { createKscreenDisplay } from './kscreen.js';
import { createHyprland, isHyprland, MENUS_TITLE, OSD_TITLE } from './hyprland.js';
import { createStorage, driveName } from './storage.js';
import { startRemote } from './remote.js';
import { createPhoneLogin, PHONE_EVENTS } from './phonelogin.js';
import * as cloudsync from './cloudsync.js';
import { newSyncCode, cleanSyncCode, showSyncCode, validSyncCode } from './syncmerge.js';
import * as viewers from './viewers.js';
import { createSyncTracker } from './sync.js';
import { runHealthChecks } from './health.js';
import { readHardware } from './hardware.js';
import { packagesFrom, provisionSummary } from './provision.js';
import os from 'node:os';
import dns from 'node:dns';
import * as discover from './discover.js';
import { PICTURE_DEFAULTS } from './mpvprops.js';

// Settings that change what's playing right now.
const LIVE_KEYS = new Set([
  'audioDevice',
  'subMode',
  'subLang',
  'subSize',
  'subBackground',
  ...Object.keys(PICTURE_DEFAULTS),
  'audioDelayMs',
  'nightMode',
  'passthrough',
  'speakers',
  'audioLang',
]);

const here = path.dirname(fileURLToPath(import.meta.url));
const DEV_URL = process.env.VITE_DEV_SERVER_URL;

// Optional override (portable installs, tests): keep all data in a given folder.
// Keep the pre-ONYX data folder (profiles, settings, favourites) — see electron/paths.js.
app.setPath('userData', userDataDir(app.getPath('appData'), process.env.IPTV_USER_DATA));
if (!app.requestSingleInstanceLock()) app.quit();
registerImageScheme();
// Keep animations smooth on integrated GPUs; never throttle the overlay.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('enable-gpu-rasterization');
// The box runs ONYX in a KWin Wayland session (onyx-wayland-session sets
// ONYX_SESSION). Elsewhere (Windows, a Linux desktop for development) it's an
// ordinary window.
const WAYLAND = process.platform === 'linux' && process.env.ONYX_SESSION === 'wayland';
if (WAYLAND) app.commandLine.appendSwitch('ozone-platform', 'wayland');
// Straight on Hyprland (no KWin, see electron/hyprland.js): mpv is the TV's one
// full-screen window and the menus / overlay float above it.
const HYPR = WAYLAND && isHyprland();
/**
 * Restart the whole TV session (KWin and ONYX), not just the app: a fresh ONYX in
 * the old KWin session could come up without the remote's key presses.
 * onyx-wayland-apps sees this flag and ends the session; the console login starts
 * a new one at once.
 */
function restartSession() {
  try {
    fs.writeFileSync('/tmp/onyx-restart-session', String(Date.now()));
  } catch {
    /* the app alone restarts */
  }
}

let mainWin = null;
let osdWin = null;
let psbId = null;

function loadRenderer(win, hash = '') {
  if (DEV_URL) return win.loadURL(`${DEV_URL}${hash ? `#${hash}` : ''}`);
  return win.loadFile(path.join(here, '..', 'dist', 'index.html'), { hash });
}

const webPreferences = {
  preload: path.join(here, 'preload.cjs'),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  spellcheck: false,
  backgroundThrottling: false,
};

function lockDown(win) {
  // Window titles are fixed ("ONYX", "ONYX overlay"): the compositor's window rules
  // and Hyprland's focus calls find the windows by title, and both pages are
  // titled "ONYX".
  win.on('page-title-updated', (e) => e.preventDefault());
  // No navigation, no popups: this is an appliance UI.
  win.webContents.on('will-navigate', (e, url) => {
    if (!DEV_URL || !url.startsWith(DEV_URL)) e.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

/** Linux input codes of a remote's Back button (KEY_BACK, KEY_ESC). */
const BACK_CODES = new Set([158, 1]);

let refitTimer = null;
function refitMainWindow() {
  clearTimeout(refitTimer);
  refitTimer = setTimeout(() => {
    if (!mainWin || mainWin.isDestroyed()) return;
    const b = displayOf().bounds;
    const cur = mainWin.getBounds();
    if (cur.width === b.width && cur.height === b.height && cur.x === b.x && cur.y === b.y) return;
    console.log(`[window] refit menus ${cur.width}×${cur.height} → ${b.width}×${b.height}`);
    if (!mainWin.isFullScreen()) return mainWin.setBounds(b);
    // Leave and re-enter full screen: the compositor sizes it to the screen again.
    mainWin.setFullScreen(false);
    setTimeout(() => {
      if (!mainWin || mainWin.isDestroyed()) return;
      mainWin.setBounds(b);
      mainWin.setFullScreen(true);
    }, 150);
  }, 400);
}

async function createMainWindow() {
  const settings = await store.getSettings();
  mainWin = new BrowserWindow({
    width: 1920,
    height: 1080,
    show: false,
    // Wayland: see-through where the mini-player's picture shows (mpv is below).
    // No frame: a framed see-through window gets drawn decorations and shadow
    // space on Wayland, which made the menus larger than the screen (the overlay,
    // frameless, was the right size).
    ...(WAYLAND ? { transparent: true, backgroundColor: '#00000000', frame: false, hasShadow: false } : { backgroundColor: '#000000' }),
    fullscreen: HYPR ? false : WAYLAND || settings.startFullscreen,
    autoHideMenuBar: true,
    title: MENUS_TITLE,
    webPreferences,
  });
  lockDown(mainWin);
  mainWin.once('ready-to-show', () => {
    mainWin.show();
    focusWin(mainWin);
  });
  // Wayland: the menus stay mapped (see-through) under a full-screen video, so if
  // they get focus the player overlay takes it back — keys belong to the player.
  if (WAYLAND) mainWin.on('focus', () => player.active && player.windowMode === 'full' && osdWin?.isVisible() && focusWin(osdWin));
  mainWin.on('closed', () => {
    mainWin = null;
    app.quit();
  });
  await loadRenderer(mainWin);
}

function createOsdWindow() {
  osdWin = new BrowserWindow({
    show: false,
    title: OSD_TITLE, // KWin keeps this window above the video (kwinrulesrc); Hyprland: electron/hyprland.js
    fullscreen: WAYLAND && !HYPR,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: true,
    webPreferences,
  });
  osdWin.setIgnoreMouseEvents(true);
  lockDown(osdWin);
  osdWin.on('closed', () => (osdWin = null));
  loadRenderer(osdWin, 'osd');
}

// ---------- one-button system updates (set-top box image only) ----------
const UPDATER = '/usr/local/sbin/stb-update';
const hasUpdater = () => process.platform === 'linux' && fs.existsSync(UPDATER);
let updateProc = null;

function checkUpdates() {
  return new Promise((resolve) => {
    if (!hasUpdater()) return resolve({ available: false });
    execFile('sudo', ['-n', UPDATER, 'check'], { timeout: 90000 }, (err, out, errOut) => {
      if (err)
        return resolve({
          available: true,
          error: String(errOut || err.message)
            .trim()
            .split('\n')
            .pop(),
        });
      try {
        resolve({ available: true, ...JSON.parse(String(out).trim().split('\n').pop()) });
      } catch {
        resolve({ available: true, error: 'Unexpected response from the updater' });
      }
    });
  });
}

/**
 * Run a long stb-update subcommand (run, provision …), streaming its
 * '@@' progress lines to the renderer as 'system:update:progress'. One at a time.
 */
function runHelper(args) {
  if (!hasUpdater()) throw new Error('Only available on the set-top box image');
  if (updateProc) return { started: false, running: true };
  const p = spawn('sudo', ['-n', UPDATER, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  updateProc = p;
  let buf = '';
  const emit = (ev) => sendMain('system:update:progress', ev);
  const onData = (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) !== -1) {
      // eslint-disable-next-line no-control-regex -- strip ANSI colour codes
      const line = buf.slice(0, i).replace(/\x1b\[[0-9;]*m/g, '');
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const m = /^@@ (\w+)\s*(.*)$/.exec(line);
      if (!m) emit({ type: 'line', text: line.slice(0, 300) });
      else if (m[1] === 'STEP') emit({ type: 'step', text: m[2] });
      else if (m[1] === 'APP_UPDATED') emit({ type: 'app', text: m[2] });
      else if (m[1] === 'REBOOT_REQUIRED') emit({ type: 'reboot' });
      else if (m[1] === 'ERROR') emit({ type: 'error', text: m[2] });
      else if (m[1] === 'DONE') emit({ type: 'done' });
    }
  };
  p.stdout.on('data', onData);
  p.stderr.on('data', onData);
  p.on('close', (code) => {
    updateProc = null;
    emit({ type: 'exit', code });
  });
  return { started: true };
}

/**
 * Boxes upgraded by an older updater may lack what 1.2 added (BlueZ, Flatpak, the
 * bluetooth service). Checked without root: binaries present + service enabled.
 */
// What 'stb-update provision' would still do: packages from this app's
// stb-system/packages.txt that aren't installed, and the Bluetooth service.
async function provisionStatus() {
  if (!hasUpdater()) return { available: false, needed: false };
  const out = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { timeout: 15000 }, (err, stdout) => resolve({ err, stdout: String(stdout || '') })));
  const missing = [];
  let pkgs = [];
  const sys = path.join(path.dirname(process.execPath), 'stb-system');
  try {
    pkgs = packagesFrom(fs.readFileSync(path.join(sys, 'packages.txt'), 'utf8'));
  } catch {
    if (!fs.existsSync('/usr/bin/bluetoothctl')) missing.push('bluez-utils');
  }
  if (pkgs.length) {
    // pacman -T prints the ones that aren't installed (exit 127 when any are missing).
    const t = await out('pacman', ['-T', ...pkgs]);
    missing.push(
      ...t.stdout
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
    );
  }
  const bt = await out('systemctl', ['is-enabled', 'bluetooth.service']);
  if (bt.err || bt.stdout.trim() !== 'enabled') missing.push('bluetooth.service');
  return { available: true, needed: missing.length > 0, missing, summary: provisionSummary(missing) };
}

/** Run the root helper with args (and optional stdin), parse its last JSON line. */
function helperJson(args, input = '', timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    if (!hasUpdater()) return reject(new Error('Only available on the set-top box image'));
    const p = spawn('sudo', ['-n', UPDATER, ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const t = setTimeout(() => p.kill(), timeoutMs);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', () => {
      clearTimeout(t);
      const last = out.trim().split('\n').pop();
      try {
        const j = JSON.parse(last);
        if (j.error) reject(new Error(j.error));
        else resolve(j);
      } catch {
        reject(new Error((err || out || 'No response from helper').trim().split('\n').pop()));
      }
    });
    p.stdin.end(input);
  });
}

/**
 * Focus one of ONYX's windows. On Hyprland, through the compositor: Electron's
 * focus() does nothing on Wayland, and focusing is what raises the menus or the
 * overlay above the full-screen video there.
 */
function focusWin(win) {
  if (!win || win.isDestroyed()) return;
  win.focus();
  if (hypr) hypr.focus(win === osdWin ? OSD_TITLE : MENUS_TITLE).catch(() => {});
}

function sendMain(channel, data) {
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send(channel, data);
}

// While the mini-player or a trailer preview floats above the menus, the main
// window leaves full-screen mode (same size, no border): a focused full-screen
// window would otherwise be stacked above the always-on-top video.
let mainWasFull = null;
function mainWindowed(on) {
  if (!mainWin || mainWin.isDestroyed() || WAYLAND) return;
  if (on) {
    if (mainWasFull == null) mainWasFull = mainWin.isFullScreen();
    if (mainWasFull) {
      const b = screen.getDisplayMatching(mainWin.getBounds()).bounds;
      mainWin.setFullScreen(false);
      mainWin.setBounds(b);
    }
  } else if (mainWasFull != null) {
    if (mainWasFull) mainWin.setFullScreen(true);
    mainWasFull = null;
  }
}

// The TV's mode, refresh rate and HDR (box only): kscreen-doctor (electron/kscreen.js).
const execCmd = (cmd, args) =>
  new Promise((resolve) =>
    execFile(cmd, args, { timeout: 10000 }, (err, stdout, stderr) => resolve({ code: err ? 1 : 0, stdout: String(stdout || ''), stderr: String(stderr || '') }))
  );
const hypr = HYPR ? createHyprland({ exec: execCmd }) : null;
const kdisp = WAYLAND && !HYPR ? createKscreenDisplay({ exec: execCmd }) : null;
// Who sets the TV's refresh rate and HDR for films: KWin on the box, Hyprland here.
const tvDisplay = hypr || (process.platform === 'linux' && hasUpdater() ? kdisp : null);
/** Settings → Picture → HDR on the TV, for the everyday picture: always on, or off. */
const desktopHdr = (s) => s?.hdrOutput === 'always';
const boxDisplay = process.platform === 'linux' && hasUpdater();
/**
 * The screen ONYX is on. Hyprland: the TV, by its place in the layout (a Wayland
 * window can't know where it is, so matching the window's bounds could pick the
 * laptop's own panel and size the overlay for it).
 */
function displayOf() {
  const r = hypr?.rect;
  if (r) {
    const all = screen.getAllDisplays();
    const d = all.find((x) => x.bounds.x === r.x && x.bounds.y === r.y) || all.find((x) => x.bounds.width === r.width && x.bounds.height === r.height);
    if (d) return d;
  }
  return mainWin ? screen.getDisplayMatching(mainWin.getBounds()) : screen.getPrimaryDisplay();
}

const player = new Player({
  resourcesPath: process.resourcesPath,
  session: WAYLAND ? 'wayland' : 'x11',
  // Hyprland: one mpv for the whole run (the TV's full-screen window).
  keepMpv: HYPR,
  // Films: refresh rate (and, on Wayland, HDR) — see Player._maybeMatchRate.
  // Resolves to { hdr: 'on' | 'tv' | 'failed' } on Wayland, for Stream info.
  matchRate:
    boxDisplay || hypr
      ? ({ fps, hdr }) => (tvDisplay ? tvDisplay.adapt({ fps, hdr }).then(() => ({ hdr: hdr ? tvDisplay.hdrStatus : null })) : Promise.resolve(false))
      : null,
  restoreRate: async () => (tvDisplay?.switched ? tvDisplay.restoreFilm() : false),
  videoMargins: (mode) => videoMargins(holeFor(mode, displayOf())),
  pipGeometry(mode) {
    const display = mainWin ? screen.getDisplayMatching(mainWin.getBounds()) : screen.getPrimaryDisplay();
    return mpvGeometry(pipRect(mode, display));
  },
  windowed(mode, item) {
    osdWin?.hide();
    mainWindowed(true);
    if (mainWin) {
      mainWin.show();
      focusWin(mainWin);
    }
    if (psbId == null) psbId = powerSaveBlocker.start('prevent-display-sleep');
    sendMain('player:window', { mode, item, hole: WAYLAND ? holeFor(mode, displayOf()) : null });
  },
  showOsd() {
    mainWindowed(false);
    sendMain('player:window', { mode: 'full' });
    if (!osdWin) createOsdWindow();
    const display = displayOf();
    osdWin.setBounds(display.bounds);
    osdWin.setAlwaysOnTop(true, 'screen-saver');
    if (!osdWin.isVisible()) osdWin.show();
    focusWin(osdWin);
    // mpv's window appears asynchronously and may grab focus; take it back.
    for (const ms of [250, 800, 1600]) setTimeout(() => player.active && osdWin?.isVisible() && focusWin(osdWin), ms);
    // X11: the menus hide under a full-screen video. Wayland: they stay mapped and
    // turn see-through instead (html.video-full) — hiding and showing them again
    // lost the mini-player's see-through corner, so docked live TV had sound only.
    if (!WAYLAND && mainWin?.isVisible()) mainWin.hide();
    if (psbId == null) psbId = powerSaveBlocker.start('prevent-display-sleep');
  },
  hideOsd() {
    osdWin?.hide();
    mainWindowed(false);
    if (mainWin) {
      mainWin.show();
      focusWin(mainWin);
    }
    if (psbId != null) {
      powerSaveBlocker.stop(psbId);
      psbId = null;
    }
  },
  toOsd(channel, data) {
    if (osdWin && !osdWin.isDestroyed()) osdWin.webContents.send(channel, data);
  },
  onClosed(summary) {
    sendMain('player:closed', summary);
  },
});

// ---------- TV remote buttons the display system can't pass on (electron/remote.js) ----------
// Full-screen playback: to the player overlay (like mpv's own keys). Otherwise: to
// the menus.
let remote = null;
function startRemoteBridge(logoCode, learned) {
  remote = startRemote({
    logoCode,
    learned,
    onKey: (ev) => {
      if (osdWin && !osdWin.isDestroyed() && osdWin.isVisible() && player.windowMode === 'full') {
        if (ev.type === 'keydown') osdWin.webContents.send('player:key', ev.key);
      } else sendMain('remote:key', ev);
    },
    onRaw: (ev) => sendMain('remote:raw', ev),
    // Escape hatch: hold Back for 8 seconds → the TV's picture settings go back to
    // KWin's defaults (no saved mode, HDR only for HDR films) and the session
    // restarts. Read straight from the remote, so it works even when the picture
    // is black and ONYX can't be seen or focused.
    onHold: async ({ code }) => {
      if (!WAYLAND || !hasUpdater() || !BACK_CODES.has(code)) return;
      console.warn('[session] Back held: resetting the display and restarting the session');
      fs.rmSync(path.join(os.homedir(), '.config/kwinoutputconfig.json'), { force: true });
      const s = await store.getSettings().catch(() => null);
      if (s?.hdrOutput === 'always') await store.updateSettings({ hdrOutput: 'auto' }).catch(() => {});
      restartSession();
      setTimeout(() => app.quit(), 200);
    },
  });
}

// ---------- USB drives and other external storage (Media section) ----------
const driveView = (d) => ({ dev: d.dev, name: driveName(d), size: d.size, fstype: d.fstype, mount: d.mount });
const storage = createStorage({
  exec: execCmd,
  onChange: (drives, added) => sendMain('storage:changed', { drives: drives.map(driveView), added: added.map(driveView) }),
});

// ---------- background sync status ("Updating TV guide…") ----------
const sync = createSyncTracker((ch, data) => sendMain(ch, data));
catalog.setSyncTracker(sync);

// ---------- sleep: stop playback and switch the picture off ----------
async function sleepDisplay(on) {
  const d = hypr || kdisp;
  return d ? d.dpms(!on) : false;
}

// ---------- box health check (Settings → System → Box health) ----------
function healthDeps() {
  return {
    exec: (cmd, args, { timeout = 10000, maxBuffer = 4 * 1024 * 1024 } = {}) =>
      new Promise((resolve, reject) =>
        execFile(cmd, args, { timeout, maxBuffer }, (err, stdout) => {
          if (err?.code === 'ENOENT') return reject(err);
          resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout || '') });
        })
      ),
    exists: (p) => fs.existsSync(p),
    canReadWrite: (p) => {
      try {
        fs.accessSync(p, fs.constants.R_OK | fs.constants.W_OK);
        return true;
      } catch {
        return false;
      }
    },
    listDir: (p) => {
      try {
        return fs.readdirSync(p);
      } catch {
        return [];
      }
    },
    freeBytes: (p) => {
      try {
        const s = fs.statfsSync(p);
        return s.bavail * s.bsize;
      } catch {
        return 0;
      }
    },
    secureStorage: async () => (await store.listProfiles()).secureStorage,
    bluetooth: () => bluetooth.status(),
    resolve: (host) => dns.promises.lookup(host).then(() => true),
    tool: (name) => resolveTool(name, { resourcesPath: process.resourcesPath }),
    kernel: os.release(),
    user: os.userInfo().username,
  };
}

// ---------- playlist sign-in from a phone (QR code on the TV) ----------
// Phone forms: a playlist (Login) or API keys (Settings).
const phoneLogin = createPhoneLogin({ onSubmit: (fields, _url, kind) => sendMain(PHONE_EVENTS[kind] || 'phonelogin:submit', fields) });

// ---------- Bluetooth controllers ----------
const bluetooth = createBluetooth({ hasUpdater, helper: (args) => helperJson(args), openExternal: (u) => shell.openExternal(u) });

// ---------- trailers ----------
const ytdlpPath = async () => resolveTool('yt-dlp', { customPath: (await store.getSettings()).ytdlpPath, resourcesPath: process.resourcesPath });
const trailers = createTrailers({
  findTmdbId: async (item) => item.tmdbId || (await getArtwork(item).catch(() => null))?.tmdbId || null,
  tmdb: async (p, params) => tmdb(p, params, ((await store.getSettings()).tmdbKey || '').trim()),
  cacheGet: artCacheGet,
  cachePut: artCachePut,
  ytdlpPath,
});
const trailersOn = async () => {
  const s = await store.getSettings();
  return !!(s.tmdbKey || '').trim() && s.trailers !== false;
};
const titleItem = (it) => ({ kind: it?.kind, id: it?.id, name: it?.name, year: it?.year, tmdbId: it?.tmdbId });

// ---------- IPC ----------
const handlers = {
  'app:error': (e) => errorlog.logError(e, app.getVersion()),
  'app:errors': () => errorlog.readErrors(),
  'app:errors-clear': () => errorlog.clearErrors(),
  'app:info': async () => {
    const s = await store.getSettings();
    return {
      version: app.getVersion(),
      platform: process.platform,
      mpvPath: resolveMpvBinary({ customPath: s.mpvPath, resourcesPath: process.resourcesPath }),
      ytdlpPath: resolveTool('yt-dlp', { customPath: s.ytdlpPath, resourcesPath: process.resourcesPath }),
      build: (() => {
        try {
          return fs.readFileSync(path.join(path.dirname(process.execPath), 'stb-version.txt'), 'utf8').trim();
        } catch {
          return null;
        }
      })(),
      updater: hasUpdater(),
      // Settings → Image: Match frame rate / HDR on the TV (the box, or Hyprland).
      tvControl: hasUpdater() || HYPR,
      compositor: HYPR ? 'hyprland' : null,
      dataDir: store.dataDir(),
      hardware: process.platform === 'linux' ? readHardware() : null,
      session: WAYLAND ? 'wayland' : process.platform === 'linux' ? 'x11' : null,
    };
  },
  'app:quit': () => app.quit(),
  'system:poweroff': async () => {
    if (!hasUpdater()) return app.quit();
    player.dispose();
    store.flushDocs();
    // Newer helpers have "poweroff"; otherwise logind lets the logged-in TV user shut down.
    const viaHelper = await new Promise((res) => execFile('sudo', ['-n', UPDATER, 'poweroff'], { timeout: 10000 }, (err) => res(!err)));
    if (viaHelper) return;
    await new Promise((res, rej) =>
      execFile('systemctl', ['poweroff'], { timeout: 10000 }, (err, _o, stderr) => (err ? rej(new Error(String(stderr || err.message).trim())) : res()))
    );
  },
  'app:restart': () => {
    // On the set-top box an autostart loop relaunches the app; elsewhere relaunch ourselves.
    if (!hasUpdater()) app.relaunch();
    else if (WAYLAND) restartSession();
    setTimeout(() => app.quit(), 200);
  },
  'system:update:check': () => checkUpdates(),
  'net:status': () => helperJson(['wifi', 'status']),
  'net:scan': () => helperJson(['wifi', 'scan']),
  'net:connect': ({ ssid, password }) => helperJson(['wifi', 'connect', String(ssid)], `${password || ''}\n`),
  'net:forget': ({ ssid }) => helperJson(['wifi', 'forget', String(ssid)]),
  'system:update:run': () => runHelper(['run']),
  'system:provision:status': () => provisionStatus(),
  'system:provision:run': () => runHelper(['provision']),
  'system:reboot': async () => {
    if (!hasUpdater()) throw new Error('Not available on this system');
    player.dispose();
    store.flushDocs();
    // The helper's "reboot"; else logind lets the logged-in TV user restart.
    const viaHelper = await new Promise((res) => execFile('sudo', ['-n', UPDATER, 'reboot'], { timeout: 10000 }, (err) => res(!err)));
    if (viaHelper) return;
    await new Promise((res, rej) =>
      execFile('systemctl', ['reboot'], { timeout: 10000 }, (err, _o, stderr) => (err ? rej(new Error(String(stderr || err.message).trim())) : res()))
    );
  },
  'app:toggleFullscreen': () => mainWin?.setFullScreen(!mainWin.isFullScreen()),

  'profiles:list': () => store.listProfiles(),
  'profiles:save': async (p) => {
    const server = normalizeServer(p.server);
    let password = p.password;
    if (!password && p.id) password = (await store.getCredentials(p.id)).password;
    const auth = await authenticate({ server, username: p.username, password });
    const saved = await store.saveProfile({ ...p, server });
    return { profile: saved, auth };
  },
  'profiles:delete': (id) => store.deleteProfile(id),
  'profiles:activate': async (id) => {
    await store.setActiveProfile(id);
    return authenticate(await store.getCredentials(id)).catch((e) => ({ error: e.message }));
  },

  'settings:get': async () => adult.publicSettings(await store.getSettings()),
  'settings:update': async (patch) => {
    patch = Object.fromEntries(Object.entries(patch || {}).filter(([k]) => !adult.PROTECTED_KEYS.includes(k)));
    if ('audioDevice' in patch) await audio.applyOutput(patch.audioDevice);
    const s = await store.updateSettings(patch);
    if ('remoteLogoCode' in patch) remote?.setLogoCode(s.remoteLogoCode);
    if ('remoteLearned' in patch) remote?.setLearned(s.remoteLearned);
    // HDR on the TV: always on / films only / off — applies to the picture at once.
    if ('hdrOutput' in patch) (hypr || (kdisp && hasUpdater() ? kdisp : null))?.desktop({ hdr: desktopHdr(s) }).catch(() => {});
    // The player overlay applies taught buttons too.
    if ('remoteLearnedKeys' in patch || 'remoteLogoKey' in patch)
      osdWin?.webContents.send('settings:keys', { remoteLearnedKeys: s.remoteLearnedKeys, remoteLogoKey: s.remoteLogoKey });
    if ('aiKey' in patch || 'ai' in patch) catalog.reapplyEnglish(sendMain).catch(() => {});
    if (Object.keys(patch).some((k) => LIVE_KEYS.has(k))) await player.applySettings(s);
    if ('theme' in patch) {
      // Each household profile keeps its own theme.
      const db = await store.loadViewers();
      viewers.saveViewer(db, { id: db.activeId, theme: patch.theme });
      await store.saveViewers();
    }
    return adult.publicSettings(s);
  },
  'adult:show': async (arg) => {
    if (arg?.show && (await activeViewerObj())?.kids) throw new Error('Not available on a Kids profile');
    return adult.publicSettings(await store.updateSettings(adult.showAdultPatch(await store.getSettings(), arg || {})));
  },

  // Household profiles ("Who's watching?")
  'viewers:list': async () => viewers.publicViewers(await store.loadViewers()),
  'viewers:activate': async ({ id, pin } = {}) => {
    const db = await store.loadViewers();
    const v = viewers.checkViewerPin(db, id, pin);
    if (db.activeId !== id && player.active) await player.stop({ reason: 'viewer' });
    db.activeId = id;
    await store.saveViewers();
    store.setActiveViewer(id);
    const s = v.theme ? await store.updateSettings({ theme: v.theme }) : await store.getSettings();
    return { viewer: viewers.publicViewer(v), settings: adult.publicSettings(s) };
  },
  'viewers:save': async ({ id, name, kids, pin } = {}) => {
    const db = await store.loadViewers();
    viewers.assertCanManage(db, id, pin);
    const v = viewers.saveViewer(db, { id, name, kids });
    await store.saveViewers();
    return viewers.publicViewer(v);
  },
  'viewers:pin': async ({ id, pin, current } = {}) => {
    const db = await store.loadViewers();
    viewers.assertCanManage(db, id, current);
    viewers.setViewerPin(db, id, { pin, current });
    await store.saveViewers();
    return viewers.publicViewers(db);
  },
  'viewers:remove': async ({ id, pin } = {}) => {
    const db = await store.loadViewers();
    viewers.assertCanManage(db, id, pin);
    viewers.removeViewer(db, id);
    await store.saveViewers();
    store.setActiveViewer(db.activeId);
    return viewers.publicViewers(db);
  },
  'viewers:askOnStart': async ({ on } = {}) => {
    const db = await store.loadViewers();
    viewers.assertCanManage(db);
    db.askOnStart = !!on;
    await store.saveViewers();
    return viewers.publicViewers(db);
  },
  'adult:pin': async (arg) => adult.publicSettings(await store.updateSettings(adult.pinPatch(await store.getSettings(), arg || {}))),
  'volume:change': async ({ action }) => {
    let r = await audio.systemVolume(action).catch(() => null);
    if (!r && player.mpv) r = await player.volume(action); // Windows/macOS: mpv's own volume
    if (r) {
      sendMain('volume:changed', r);
      if (osdWin && !osdWin.isDestroyed()) osdWin.webContents.send('volume:changed', r);
    }
    return r;
  },
  'audio:outputs': async () => {
    const s = await store.getSettings();
    const mpvBinary = resolveMpvBinary({ customPath: s.mpvPath, resourcesPath: process.resourcesPath });
    const r = await audio.listOutputs({ mpvBinary });
    return { ...r, current: s.audioDevice || 'auto' };
  },

  'catalog:load': ({ profileId, force }) => catalog.loadCatalog(profileId, { force }, sendMain),
  'epg:load': ({ profileId, force }) => catalog.loadEpg(profileId, { force }, sendMain),
  'epg:nowNext': ({ profileId, ids, at }) => catalog.epgNowNext(profileId, ids, at),
  'epg:range': ({ profileId, epgId, from, limit }) => catalog.epgRange(profileId, epgId, from, limit),
  'epg:grid': ({ profileId, ids, from, to }) => catalog.epgGrid(profileId, ids, from, to),
  'epg:short': ({ profileId, streamId }) => catalog.shortEpg(profileId, streamId),
  'epg:search': ({ profileId, ...q }) => catalog.epgSearch(profileId, q),
  'epg:status': ({ profileId }) => catalog.epgStatus(profileId),
  'epg:candidates': ({ profileId, ...q }) => catalog.epgCandidates(profileId, q),
  'epg:fix': ({ profileId, streamId, key }) => catalog.epgFixChannel(profileId, streamId, key, sendMain),
  'epg:live': ({ profileId, ids }) => catalog.epgLive(profileId, ids),
  'catchup:play': async ({ profileId, channel, prog }) => player.play({ profileId, items: [await catalog.catchupItem(profileId, channel, prog)], index: 0 }),
  'ai:blurb': (q) => ai.guideBlurb(q),
  'vod:info': ({ profileId, item }) => catalog.vodInfo(profileId, item),
  'series:info': ({ profileId, item }) => catalog.seriesInfo(profileId, item),
  'cache:clear': async ({ profileId }) => {
    await catalog.clearCaches(profileId);
    await clearImageCache();
    await clearArtworkCache();
    await ai.clearAiCache();
  },

  'art:get': (q) => getArtwork(q),
  'art:testKey': (key) => testTmdbKey(key),
  // Claude (Settings → Library): English text, search suggestions, picks.
  'ai:testKey': (key) => ai.testAiKey(key),
  'ai:english': ({ text }) => ai.englishText(text),
  'ai:suggest': ({ query }) => ai.suggest(query),
  'ai:ask': (q) => ai.ask(q),
  // Sync across devices (electron/cloudsync.js).
  'cloudsync:now': ({ profileId }) => cloudsync.syncNow(profileId),
  'cloudsync:status': async ({ profileId }) => {
    const code = (await store.getSettings()).syncCode || '';
    return {
      on: validSyncCode(code),
      code: showSyncCode(code),
      last: await cloudsync.lastSync(profileId),
      as: await cloudsync.syncIdentity(profileId).catch(() => null),
    };
  },
  'cloudsync:start': async ({ profileId, code }) => {
    const c = code ? cleanSyncCode(code) : newSyncCode();
    if (!validSyncCode(c)) throw new Error('That code doesn’t look right: it’s 25 letters and numbers.');
    await store.updateSettings({ syncCode: c });
    await cloudsync.resetSync();
    const r = await cloudsync.syncNow(profileId);
    return { code: showSyncCode(c), ...r };
  },
  'cloudsync:stop': async () => {
    await store.updateSettings({ syncCode: '' });
    await cloudsync.resetSync();
    return true;
  },
  // Reminders (src/lib/reminders.js): a banner over full-screen playback, and
  // "Watch now" from it when the channel isn't in what's playing.
  'reminder:osd': (r) => {
    player.ui.toOsd?.('osd:reminder', r);
    return true;
  },
  'reminder:watch': async (r) => {
    await player.stop({ reason: 'user' });
    sendMain('reminder:watch', r);
    return true;
  },
  'ai:recap': (q) => ai.recap(q),
  // Asked during playback for something the player can't do itself (OsdApp): stop
  // and show it in the menus.
  'ask:show': async (p) => {
    await player.stop({ reason: 'user' });
    sendMain('ask:show', p);
    return true;
  },
  'ai:recommend': (q) => ai.recommend(q),
  'discover:lists': ({ kind, names }) => discover.getLists(kind, names),
  'sync:status': () => ({ tasks: sync.list() }),
  'health:check': async () => {
    if (process.platform !== 'linux' || !hasUpdater()) return { unsupported: true, checks: [], problems: 0 };
    return runHealthChecks({ ...healthDeps(), hdrSetting: (await store.getSettings()).hdrOutput });
  },
  'system:sleep': async () => {
    await player.stop({ reason: 'sleep' }); // also frees the provider connection
    sendMain('power:sleeping', true);
    return { screenOff: await sleepDisplay(true) };
  },
  'system:wake': () => sleepDisplay(false),
  // The player overlay's Home / logo buttons: the menus go there (player docked).
  'ui:navigate': ({ to } = {}) => {
    if (['home', 'guide', 'logo'].includes(to)) sendMain('ui:navigate', { to });
    return true;
  },
  // Requests from other apps (Lumen) exist only on Android: nothing to collect here.
  'ui:takeOpen': () => null,
  'phonelogin:start': (arg) => phoneLogin.start(arg || {}),
  'phonelogin:stop': () => phoneLogin.stop(),
  'bt:status': () => bluetooth.status(),
  'bt:scan': ({ seconds } = {}) => bluetooth.scan(seconds),
  'bt:pair': ({ mac }) => bluetooth.pair(mac),
  'bt:connect': ({ mac }) => bluetooth.connect(mac),
  'bt:disconnect': ({ mac }) => bluetooth.disconnect(mac),
  'bt:forget': ({ mac }) => bluetooth.forget(mac),
  'bt:openSystemSettings': () => bluetooth.openSystemSettings(),
  'trailer:get': async ({ item }) => ((await trailersOn()) ? trailers.get(titleItem(item)) : { available: false }),
  'trailer:play': async ({ profileId, item, title, mode = 'full', muted = false }) => {
    const t = await trailers.prepare(titleItem(item));
    if (!t) throw new Error('No trailer found');
    const trailer = { kind: 'trailer', id: `yt:${t.key}`, name: title || item.name, load: trailerLoad(t), from: { kind: item.kind, id: item.id } };
    await player.play({ profileId, items: [trailer], index: 0, resume: false, mode: ['peek', 'hero'].includes(mode) ? mode : 'full', muted: !!muted });
  },
  'discover:recs': ({ item }) => discover.getRecommendations(item),
  'discover:details': ({ kind, tmdbId }) => discover.getDetails(kind, tmdbId),
  'discover:credits': ({ kind, tmdbId }) => discover.getCredits(kind, tmdbId),
  'discover:person': ({ id }) => discover.getPerson(id),
  'discover:collection': ({ id }) => discover.getCollection(id),
  'art:refreshLogos': async ({ profileId }) => {
    if ((await store.getSettings()).logoSource === 'off') throw new Error('Channel logos are set to "Provider logos only"');
    return catalog.refreshLogos(profileId, sendMain, { force: true });
  },
  'doc:get': ({ profileId, name }) => store.getDoc(profileId, name),
  'doc:set': ({ profileId, name, data }) => store.setDoc(profileId, name, data),

  'player:play': (args) => {
    // Local files may only come from a connected drive.
    if ((args?.items || []).some((it) => it.kind === 'file' && !storage.allowed(it.id))) throw new Error('That file isn’t on a connected drive');
    return player.play(args);
  },
  'storage:drives': async () => (await storage.scan()).map(driveView),
  'storage:list': ({ path: dir }) => storage.list(dir),
  'storage:eject': async ({ dev }) => {
    if (player.session?.items.some((it) => it.kind === 'file')) await player.stop({ reason: 'eject' });
    return storage.eject(dev);
  },
  'player:command': (cmd) => player.command(cmd),
  'player:playlist': () => player.session?.items ?? [],
};

// Sleep timer (player ≡ menu) ends with the app's own Sleep.
player.ui.sleep = () => handlers['system:sleep']();
// Live → "Watch from the start": the programme on now, from the provider's recordings.
player.ui.restartLive = async (session, item) => {
  if (!item?.archive) return { message: 'This channel doesn’t keep programmes to watch again' };
  const now = item.epg ? catalog.epgNowNext(session.profileId, [item.epg])[item.epg]?.now : null;
  if (!now) return { message: 'No guide for this programme, so it can’t restart' };
  try {
    const cu = await catalog.catchupItem(session.profileId, item, now);
    await player.play({ profileId: session.profileId, items: [cu], index: 0 });
    return { message: `From the start: ${now.title}` };
  } catch (e) {
    return { message: e.message };
  }
};

for (const [channel, fn] of Object.entries(handlers)) {
  ipcMain.handle(channel, async (_e, arg) => {
    try {
      return { ok: true, data: await fn(arg) };
    } catch (err) {
      console.error(`[ipc] ${channel}:`, err);
      return { ok: false, error: String(err?.message || err) };
    }
  });
}

// ---------- lifecycle ----------
app.on('second-instance', () => {
  if (mainWin) {
    if (!player.active) mainWin.show();
    focusWin(mainWin);
  }
});

async function activeViewerObj() {
  const db = await store.loadViewers();
  return db.list.find((v) => v.id === db.activeId) || null;
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  store.setActiveViewer((await store.loadViewers()).activeId);
  handleImageProtocol();
  // Wayland: KWin may start the TV at its "preferred" 1080p; use 4K (UI scaled 2×) —
  // before the windows open, so they're sized for the final screen.
  const desk = hypr || (kdisp && hasUpdater() ? kdisp : null);
  if (desk) {
    const s = await store.getSettings().catch(() => null);
    await Promise.race([desk.desktop({ hdr: desktopHdr(s) }).catch(() => {}), new Promise((r) => setTimeout(r, 6000))]);
  }
  if (hypr) {
    // Rules first, then mpv (the TV's full-screen window, black for now), then
    // the menus, which open above it.
    await Promise.race([hypr.setup().catch(() => false), new Promise((r) => setTimeout(r, 4000))]);
    await Promise.race([player.warm(), new Promise((r) => setTimeout(r, 8000))]);
  }
  await createMainWindow();
  createOsdWindow(); // pre-warm so the first playback overlay appears instantly
  storage.start();
  store.getSettings().then((s) => startRemoteBridge(s.remoteLogoCode, s.remoteLearned));
  // The screen's size or scale changed (4K at start, or the TV reconnected):
  // a full-screen menu window keeps its old size on Wayland, which made the menus
  // too big (or cut off) next to the player overlay. Fit it to the screen again.
  screen.on('display-metrics-changed', () => refitMainWindow());
  // Keys only reach a focused window. If focus ends up nowhere (a window closed or
  // hid — mpv, a trailer — and the compositor gave it to no one), the
  // remote did nothing and no button was highlighted. Give it back to ONYX.
  setInterval(async () => {
    if (BrowserWindow.getFocusedWindow()) return;
    // Hyprland is a desktop: another app on another screen may have focus. Only
    // step in when nothing (or ONYX's own video) has it.
    if (hypr && !(await hypr.focusIsFree())) return;
    const target = player.active && player.windowMode === 'full' && osdWin?.isVisible() ? osdWin : mainWin?.isVisible() ? mainWin : null;
    if (target && !target.isDestroyed()) focusWin(target);
  }, 1500);
  setTimeout(() => pruneImageCache().catch(() => {}), 15000);
  // Re-apply a chosen sound output after login (the box's boot script picks HDMI).
  const applySavedAudio = async () => {
    const s = await store.getSettings();
    if (/^(pa|sink):/.test(String(s.audioDevice || ''))) await audio.applyOutput(s.audioDevice).catch(() => {});
  };
  setTimeout(applySavedAudio, 4000);
  setTimeout(applySavedAudio, 25000);
});

for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => app.quit());

app.on('before-quit', () => {
  hypr?.dispose();
  player.dispose();
  store.flushDocs();
  catalog.shutdownWorker();
});

app.on('window-all-closed', () => app.quit());
