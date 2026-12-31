// Local persistence: profiles (password encrypted with the OS keystore via
// Electron safeStorage — DPAPI on Windows, libsecret/kwallet on Linux),
// app settings, and per-profile JSON documents (favorites, progress, caches).
import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { defaultViewers, viewerDocDir, MAIN } from './viewers.js';

export const dataDir = () => app.getPath('userData');
export const profileDir = (profileId) => {
  if (!/^[a-z0-9-]+$/i.test(profileId)) throw new Error('Bad profile id');
  return path.join(dataDir(), 'profiles', profileId);
};

export async function readJson(file, fallback) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

/** Atomic write: temp file + rename, so a power cut never corrupts state. */
export async function writeJson(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(data));
  await fsp.rename(tmp, file);
}

export function writeJsonSync(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

// ---------- secrets ----------
// Electron >= 40 prefers the async safeStorage API; fall back to the sync one on older versions.
// On Linux the async API waits on Electron's key service, which can never answer without
// a keyring (ONYX's own desktop session); the direct API answers at once there.
const hasAsync = typeof safeStorage.encryptStringAsync === 'function' && process.platform !== 'linux';
// Asking can hang for good on Linux when no keyring answers on D-Bus, so give up after
// a few seconds (and remember: the answer doesn't change while ONYX runs).
let securePromise = null;
export function secureAvailable({ timeoutMs = 4000 } = {}) {
  securePromise ??= Promise.race([
    Promise.resolve()
      .then(() => (hasAsync ? safeStorage.isAsyncEncryptionAvailable() : safeStorage.isEncryptionAvailable()))
      .catch(() => false),
    new Promise((resolve) => setTimeout(() => resolve(false), timeoutMs)),
  ]).then((ok) => !!ok);
  return securePromise;
}
async function encryptSecret(plain) {
  if (await secureAvailable()) {
    const buf = hasAsync ? await safeStorage.encryptStringAsync(plain) : safeStorage.encryptString(plain);
    return { enc: 'safe', v: buf.toString('base64') };
  }
  // No OS keystore (e.g. headless Linux): obfuscate only. Shown in Settings.
  return { enc: 'b64', v: Buffer.from(plain, 'utf8').toString('base64') };
}
async function decryptSecret(s) {
  if (!s) return '';
  if (s.enc !== 'safe') return Buffer.from(s.v, 'base64').toString('utf8');
  const buf = Buffer.from(s.v, 'base64');
  try {
    return await withTimeout(
      Promise.resolve().then(async () => (hasAsync ? (await safeStorage.decryptStringAsync(buf)).result : safeStorage.decryptString(buf))),
      6000
    );
  } catch {
    throw new Error('ONYX couldn’t read the saved password. Edit the playlist and enter the password again.');
  }
}

function withTimeout(p, ms) {
  let t;
  return Promise.race([p, new Promise((_, reject) => (t = setTimeout(() => reject(new Error('timed out')), ms)))]).finally(() => clearTimeout(t));
}

// ---------- profiles ----------
const profilesFile = () => path.join(dataDir(), 'profiles.json');
let profilesCache = null;

async function loadProfiles() {
  profilesCache ??= await readJson(profilesFile(), { activeId: null, list: [] });
  return profilesCache;
}

const publicProfile = (p) => ({
  id: p.id,
  name: p.name,
  server: p.server,
  username: p.username,
  createdAt: p.createdAt,
});

export async function listProfiles() {
  const db = await loadProfiles();
  return {
    activeId: db.activeId,
    list: db.list.map(publicProfile),
    secureStorage: await secureAvailable(),
  };
}

export async function getCredentials(profileId) {
  const db = await loadProfiles();
  const p = db.list.find((x) => x.id === profileId);
  if (!p) throw new Error('Profile not found');
  return { server: p.server, username: p.username, password: await decryptSecret(p.password) };
}

export async function saveProfile({ id, name, server, username, password }) {
  const db = await loadProfiles();
  let p = id && db.list.find((x) => x.id === id);
  if (!p) {
    p = { id: crypto.randomUUID(), createdAt: Date.now() };
    db.list.push(p);
  }
  p.name = name || username;
  p.server = server;
  p.username = username;
  if (password) p.password = await encryptSecret(password); // blank = keep existing
  await writeJson(profilesFile(), db);
  return publicProfile(p);
}

export async function deleteProfile(id) {
  const db = await loadProfiles();
  db.list = db.list.filter((p) => p.id !== id);
  if (db.activeId === id) db.activeId = db.list[0]?.id ?? null;
  await writeJson(profilesFile(), db);
  await fsp.rm(profileDir(id), { recursive: true, force: true });
}

export async function setActiveProfile(id) {
  const db = await loadProfiles();
  db.activeId = id;
  await writeJson(profilesFile(), db);
}

// ---------- settings ----------
// The ONYX remote's default button mapping (keep in step with src/lib/buttonmap.js):
// window key → the function it does.
export const DEFAULT_BUTTON_KEYS = Object.freeze({ '=': 'AudioVolumeUp', '-': 'AudioVolumeDown', c: 'ContextMenu', Escape: 'BrowserHome' });

export const DEFAULT_SETTINGS = {
  liveFormat: 'ts', // ts | m3u8
  hwdec: 'auto-safe', // auto-safe | d3d11va | vaapi | nvdec | no
  maxQuality: 'best', // best | 1080p | HD: which version of a title listed in several qualities plays
  deinterlace: false,
  mpvPath: '', // custom mpv binary; empty = bundled, then PATH
  catalogTtlHours: 12,
  epgTtlHours: 6,
  osdTimeoutSec: 4,
  screensaverMin: 3,
  startFullscreen: true,
  theme: 'amber', // amber | cyan | crimson | violet | mono | bold: red | green | blue | purple | orange
  trailers: true, // Trailer button on film/series pages (needs a TMDB key and yt-dlp)
  ytdlpPath: '', // custom yt-dlp binary; empty = bundled, then PATH
  pipOnBack: true, // Back from live TV / a trailer keeps it playing in a corner
  showHints: true, // button hints, bottom right
  boldFocus: false, // Settings → General → High-contrast focus: ring and glow round the focused item
  uiSounds: true, // navigation clicks
  rumble: true, // controller rumble on edges and dialogs
  provisionPrompted: false, // the one-time "Finish installing the update" prompt was shown
  showAdult: false, // adult channels hidden unless switched on (PIN-guarded if a PIN is set)
  adultPinHash: '',
  overscan: 0, // per-edge safe margin for TVs that crop the picture
  osdOverscan: 0, // the player overlay's own Screen fit (the menus use overscan)
  tmdbKey: '', // free key from themoviedb.org (v3 key or v4 read token)
  aiKey: '', // Anthropic API key: English titles/descriptions, AI search and picks (electron/ai.js)
  ai: true, // AI features on when a key is set
  artSource: 'prefer', // movies/series artwork: prefer (TMDB first) | missing (provider first) | off
  logoSource: 'prefer', // channel logos: prefer (official logos first) | missing (provider first) | off
  audioDevice: 'auto', // auto | pa:<card>|<profile> | sink:<name> (PipeWire) | mpv:<device>
  subMode: 'off', // off | on
  // Picture (mpv video equalizer etc.)
  brightness: 0,
  contrast: 0,
  saturation: 0,
  gamma: 0,
  aspect: 'auto', // auto | 16:9 | 4:3 | 21:9 | zoom | stretch
  upscaling: 'standard', // fast | standard | high | ai (adaptive, electron/upscale.js)
  deband: false,
  toneMapping: 'auto', // auto | natural | bright (HDR → SDR)
  hdrPeak: 'fixed', // fixed | dynamic: measure each HDR frame (smoother off)
  // Remote (Settings → Remote buttons): what the logo button does, and the learned
  // codes of a logo button that isn't recognised by default.
  remoteLogo: 'search', // search | live | favorites | settings | sleep
  remoteLogoCode: null, // Linux input code (electron/remote.js)
  remoteLogoKey: null, // or the key name the window gets
  remoteLearned: {}, // Settings → Remote buttons: Linux input code → key name ('AudioVolumeUp'…)
  remoteLearnedKeys: DEFAULT_BUTTON_KEYS, // …or the key name the window gets → key name
  dedupe: true, // Duplicate titles: one listing per title, its best quality (Settings → General)
  liveOrder: 'auto', // Live TV channel order: 'auto' (UK order for UK playlists) | 'uk' (Sky / Freeview numbers) | 'provider'
  guideFreeview: true, // TV guide: also use the Freeview guide (UK free-to-air, accurate times) where it covers a channel
  guideRegion: 'london', // TV guide: which regional BBC One / ITV / Channel 4 listings to use
  guideUrls: '', // TV guide: extra XMLTV guide addresses (one per line)
  sportTeams: '', // Sport reminders: team names (comma separated) → reminders for their matches in the guide
  syncCode: '', // Sync across devices: the household's code (electron/cloudsync.js); empty = off
  matchRate: 'films', // films | off: TV refresh rate follows films and episodes (box)
  hdrOutput: 'always', // always | auto (HDR films only) | off: the TV's HDR mode (box)
  // Sound
  audioLang: 'en', // preferred audio track language ('auto' = the stream's default)
  audioDelayMs: 0,
  nightMode: 'off', // off | night | level
  passthrough: false, // Dolby/DTS bitstream to a soundbar/AV receiver
  speakers: 'auto', // auto | stereo
  subLang: 'en',
  subSize: 'medium', // small | medium | large | xlarge
  subBackground: 'box', // box | outline
};
const settingsFile = () => path.join(dataDir(), 'settings.json');
let settingsCache = null;

export async function getSettings() {
  if (!settingsCache) {
    const saved = await readJson(settingsFile(), {});
    // v2 defaults: TMDB artwork first, subtitles off (earlier builds defaulted otherwise).
    if (!saved.theme && saved.accent) {
      // Accent colours → themes.
      saved.theme = { '#DC143C': 'crimson', '#A78BFA': 'violet', '#F59E0B': 'amber', '#10B981': 'cyan', '#3B82F6': 'amber' }[saved.accent] || 'amber';
    }
    if (!saved.v3) {
      if (saved.logoSource === 'missing') delete saved.logoSource; // v3: official logos first
      saved.v3 = true;
    }
    // v6: HDR on the TV always on (the Minisforum AI X1 Pro box); was HDR films only.
    if (!saved.v6) {
      if (!saved.hdrOutput || saved.hdrOutput === 'auto') saved.hdrOutput = 'always';
      saved.v6 = true;
    }
    // v5: the ONYX remote's button mapping by default (only if nothing was taught).
    if (!saved.v5) {
      if (!saved.remoteLearnedKeys || !Object.keys(saved.remoteLearnedKeys).length) saved.remoteLearnedKeys = { ...DEFAULT_BUTTON_KEYS };
      saved.v5 = true;
    }
    // v4: English audio by default (it used to be the stream's own default).
    if (!saved.v4) {
      if (!saved.audioLang || saved.audioLang === 'auto') saved.audioLang = 'en';
      saved.v4 = true;
    }
    if (!saved.v2) {
      if (saved.artSource === 'missing') delete saved.artSource;
      if (saved.subMode && saved.subMode !== 'on') delete saved.subMode;
      saved.v2 = true;
    }
    settingsCache = { ...DEFAULT_SETTINGS, ...saved };
  }
  return settingsCache;
}
export async function updateSettings(patch) {
  const s = await getSettings();
  for (const k of Object.keys(patch)) if (k in DEFAULT_SETTINGS) s[k] = patch[k];
  await writeJson(settingsFile(), s);
  return s;
}

// ---------- household profiles ("Who's watching?") ----------
const viewersFile = () => path.join(dataDir(), 'viewers.json');
let viewersCache = null;
export async function loadViewers() {
  viewersCache ??= await readJson(viewersFile(), defaultViewers());
  if (!viewersCache.list?.length) viewersCache = defaultViewers();
  return viewersCache;
}
export async function saveViewers() {
  await writeJson(viewersFile(), viewersCache);
}
/** Whose favourites / progress are read and written (synchronous: set at activation). */
let activeViewer = MAIN;
export const getActiveViewer = () => activeViewer;
export function setActiveViewer(id) {
  activeViewer = id || MAIN;
}

// ---------- per-profile documents (favorites, progress, searches) ----------
// Each household profile has its own copy per playlist (see viewers.js).
// Documents the menus may read and write (doc:get / doc:set); anything else is refused.
const DOCS = new Set(['favorites', 'progress', 'ui', 'searches', 'reminders', 'new-episodes']);
const docCache = new Map(); // key -> {data, timer, file}
const docKey = (profileId, name) => `${profileId}/${activeViewer}/${name}`;
const docFile = (profileId, name, viewer = activeViewer) => path.join(viewerDocDir(profileDir(profileId), viewer), `${name}.json`);

export async function getDoc(profileId, name) {
  if (!DOCS.has(name)) throw new Error('Unknown document');
  const key = docKey(profileId, name);
  if (!docCache.has(key)) {
    const file = docFile(profileId, name);
    docCache.set(key, { data: await readJson(file, {}), timer: null, file });
  }
  return docCache.get(key).data;
}

/** The in-memory copy of a document, if loaded (synchronous). */
export function peekDoc(profileId, name) {
  return docCache.get(docKey(profileId, name))?.data ?? null;
}

/** Replace a document in memory and persist it (debounced). */
export async function setDoc(profileId, name, data) {
  const key = docKey(profileId, name);
  if (!docCache.has(key)) await getDoc(profileId, name); // already loaded → update synchronously
  const entry = docCache.get(key);
  entry.data = data;
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => {
    entry.timer = null;
    writeJson(entry.file, entry.data).catch(console.error);
  }, 500);
  return data;
}

/** Flush pending debounced writes synchronously (called on quit). */
export function flushDocs() {
  for (const entry of docCache.values()) {
    if (!entry.timer) continue;
    clearTimeout(entry.timer);
    writeJsonSync(entry.file, entry.data);
  }
}
