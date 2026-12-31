// ONYX's back end on Android (NVIDIA Shield): the same modules the desktop app runs
// in Electron's main process (electron/*.js: Xtream client, catalogue + TV guide,
// profiles, favourites, progress, the player session), running in the main page,
// with Node and Electron APIs replaced by small shims (src/android/shims) and the
// native side (window.OnyxNative): files, the network proxy, Keystore, and the
// video player (Media3 ExoPlayer, driven through src/android/mpv.js).
import * as errorlog from '../../electron/errorlog.js';
import './globals.js';
import * as store from '../../electron/store.js';
import * as catalog from '../../electron/catalog.js';
import { authenticate, normalizeServer } from '../../electron/xtream.js';
import { Player } from '../../electron/player.js';
import * as ai from '../../electron/ai.js';
import { getArtwork, testTmdbKey, clearArtworkCache } from '../../electron/artwork.js';
import * as adult from '../../electron/adult.js';
import * as viewers from '../../electron/viewers.js';
import { createSyncTracker } from '../../electron/sync.js';
import * as discover from '../../electron/discover.js';
import { holeFor, videoMargins } from '../../electron/pip.js';
import { readHardware } from './hardware.js';
import { createPhoneForms, PHONE_EVENTS } from '../../electron/phonelogin.js';
import * as cloudsync from '../../electron/cloudsync.js';
import { newSyncCode, cleanSyncCode, showSyncCode, validSyncCode } from '../../electron/syncmerge.js';

const N = window.OnyxNative;

// ---------- events to the pages ----------
const listeners = new Map(); // channel → Set(cb), this (main) page
export function on(channel, cb) {
  if (!listeners.has(channel)) listeners.set(channel, new Set());
  listeners.get(channel).add(cb);
  return () => listeners.get(channel)?.delete(cb);
}
export function sendMain(channel, data) {
  for (const cb of listeners.get(channel) || []) {
    try {
      cb(data);
    } catch (e) {
      console.error(`[${channel}]`, e);
    }
  }
}
const toOsd = (channel, data) => N.toOsd(channel, JSON.stringify(data ?? null));

// ---------- player ----------
const display = () => ({ bounds: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }, scaleFactor: 1 });

const player = new Player({
  resourcesPath: '',
  // The video is a native surface below the (see-through) pages, like mpv below
  // KWin's windows on the box: the same "video margins" place it.
  session: 'wayland',
  matchRate: async ({ fps, hdr }) => JSON.parse(N.matchRate(fps || 0, !!hdr) || 'null'),
  restoreRate: async () => N.restoreRate(),
  videoMargins: (mode) => videoMargins(holeFor(mode, display())),
  pipGeometry: () => '',
  windowed(mode, item) {
    N.showOsd(false);
    sendMain('player:window', { mode, item, hole: holeFor(mode, display()) });
  },
  showOsd() {
    sendMain('player:window', { mode: 'full' });
    N.showOsd(true);
  },
  hideOsd() {
    N.showOsd(false);
  },
  toOsd,
  onClosed(summary) {
    sendMain('player:closed', summary);
  },
});

// ---------- typing on a phone (playlist, API keys): a one-use form on the home network ----------
// The native side runs the little web server (PhoneServer.kt) and asks this page
// what to answer; the forms are the box's (electron/phonelogin.js).
const phoneForms = createPhoneForms();
window.__onyxPhone = (id, method, path, body) => {
  const r = phoneForms.respond({ method, path, body });
  N.phoneReply(id, r.code, r.html);
  if (r.fields) sendMain(PHONE_EVENTS[r.kind] || 'phonelogin:submit', r.fields);
};

// Remote buttons the page never gets as keys (native side): to the player overlay
// while a video is full screen, otherwise to the menus.
window.__onyxRemote = (ev) => {
  if (player.active && player.windowMode === 'full') toOsd('player:key', ev.key);
  else sendMain('remote:key', ev);
};

// ---------- background sync ("Updating…") ----------
const sync = createSyncTracker((ch, data) => sendMain(ch, data));
catalog.setSyncTracker(sync);

const activeViewerObj = async () => {
  const db = await store.loadViewers();
  return db.list?.find?.((v) => v.id === db.activeId) || null;
};
const unsupported = () => {
  throw new Error('Not available on Android');
};
const LIVE_KEYS = new Set(['subMode', 'subLang', 'subSize', 'subBackground', 'audioLang']);

const handlers = {
  'app:error': (e) => errorlog.logError(e, N.version()),
  'app:errors': () => errorlog.readErrors(),
  'app:errors-clear': () => errorlog.clearErrors(),
  'app:info': async () => ({
    version: N.version(),
    platform: 'android',
    build: null,
    updater: false,
    dataDir: store.dataDir(),
    hardware: readHardware(),
    session: 'android',
  }),
  'app:quit': () => N.exit(),
  'app:restart': () => location.reload(),
  'system:poweroff': () => N.exit(),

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
    const s = await store.updateSettings(patch);
    if ('remoteLearnedKeys' in patch || 'remoteLogoKey' in patch)
      toOsd('settings:keys', { remoteLearnedKeys: s.remoteLearnedKeys, remoteLogoKey: s.remoteLogoKey });
    if ('aiKey' in patch || 'ai' in patch) catalog.reapplyEnglish(sendMain).catch(() => {});
    if (Object.keys(patch).some((k) => LIVE_KEYS.has(k))) await player.applySettings(s);
    if ('theme' in patch) {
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
  'adult:pin': async (arg) => adult.publicSettings(await store.updateSettings(adult.pinPatch(await store.getSettings(), arg || {}))),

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
  'viewers:askOnStart': async ({ on: v } = {}) => {
    const db = await store.loadViewers();
    viewers.assertCanManage(db);
    db.askOnStart = !!v;
    await store.saveViewers();
    return viewers.publicViewers(db);
  },

  // Volume: the Shield's own (the remote's volume buttons work the same way).
  'volume:change': async ({ action }) => {
    const r = JSON.parse(N.volume(String(action)) || 'null');
    if (r) {
      sendMain('volume:changed', r);
      toOsd('volume:changed', r);
    }
    return r;
  },
  'audio:outputs': async () => ({ outputs: [], current: 'auto' }),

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
    N.clearImageCache();
    await clearArtworkCache();
    await ai.clearAiCache();
  },

  'art:get': (q) => getArtwork(q),
  'art:testKey': (key) => testTmdbKey(key),
  'art:refreshLogos': async ({ profileId }) => {
    if ((await store.getSettings()).logoSource === 'off') throw new Error('Channel logos are set to "Provider logos only"');
    return catalog.refreshLogos(profileId, sendMain, { force: true });
  },
  'ai:testKey': (key) => ai.testAiKey(key),
  'ai:english': ({ text }) => ai.englishText(text),
  'ai:suggest': ({ query }) => ai.suggest(query),
  'ai:ask': (q) => ai.ask(q),
  // Opened from another app on the TV (Lumen): MainActivity keeps the request until asked.
  'ui:takeOpen': () => {
    const s = N.takeOpen?.();
    return s ? JSON.parse(s) : null;
  },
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
  'discover:recs': ({ item }) => discover.getRecommendations(item),
  'discover:details': ({ kind, tmdbId }) => discover.getDetails(kind, tmdbId),
  'discover:credits': ({ kind, tmdbId }) => discover.getCredits(kind, tmdbId),
  'discover:person': ({ id }) => discover.getPerson(id),
  'discover:collection': ({ id }) => discover.getCollection(id),
  'sync:status': () => ({ tasks: sync.list() }),
  'health:check': () => ({ unsupported: true, checks: [], problems: 0 }),
  'system:sleep': async () => {
    await player.stop({ reason: 'sleep' });
    sendMain('power:sleeping', true);
    return { screenOff: false };
  },
  'system:wake': () => true,
  'ui:navigate': ({ to } = {}) => {
    if (['home', 'guide', 'logo'].includes(to)) sendMain('ui:navigate', { to });
    return true;
  },
  'trailer:get': async () => ({ available: false }),
  'doc:get': ({ profileId, name }) => store.getDoc(profileId, name),
  'doc:set': ({ profileId, name, data }) => store.setDoc(profileId, name, data),

  'player:play': (args) => {
    if ((args?.items || []).some((it) => it.kind === 'file')) throw new Error('Local files aren’t available on Android yet');
    return player.play(args);
  },
  'player:command': (cmd) => player.command(cmd),
  'player:playlist': () => player.session?.items ?? [],
  // Updates: the newest APK is the release "android" (see .github/workflows/android.yml).
  'android:update:check': async () => {
    const res = await fetch('https://api.github.com/repos/ParkPilot-AI/oled-iptv-stb/releases/tags/android', {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!res.ok) throw new Error(`Couldn’t check for updates (HTTP ${res.status})`);
    const rel = await res.json();
    const latest = /(\d+\.\d+\.\d+)/.exec(rel.name || '')?.[1] || null;
    const asset = (rel.assets || []).find((a) => /\.apk$/i.test(a.name));
    const current = N.version();
    return { current, latest, url: asset?.browser_download_url || null, newer: !!(latest && asset && newerVersion(latest, current)) };
  },
  'android:update:install': ({ url } = {}) =>
    new Promise((resolve, reject) => {
      if (!/^https:\/\/github\.com\/ParkPilot-AI\/oled-iptv-stb\/releases\/download\//.test(url || '')) return reject(new Error('Not an ONYX download'));
      window.__onyxUpdateDone = (ok, msg) => (ok ? resolve(true) : reject(new Error(msg || 'Update failed')));
      N.installUpdate(url);
    }),
  'storage:drives': async () => [],
  'net:status': unsupported,
  'bt:status': unsupported,
  'system:update:check': unsupported,
  'phonelogin:start': ({ kind } = {}) => {
    const srv = JSON.parse(N.phoneStart() || '{}');
    if (srv.error) return { error: srv.error };
    return { url: `http://${srv.ip}:${srv.port}/${phoneForms.start(kind)}` };
  },
  'phonelogin:stop': () => {
    N.phoneStop();
    phoneForms.stop();
  },
  'trailer:play': unsupported,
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

/** "2.10.0" > "2.9.3" */
export function newerVersion(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}

/** Results cross to the pages as JSON (like Electron's IPC): no shared objects. */
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

export async function invoke(channel, arg) {
  const h = handlers[channel];
  if (!h) throw new Error(`Not available on Android (${channel})`);
  return clone(await h(arg));
}

// The player overlay page (a second WebView) calls in through the native side.
window.__onyxServe = async (id, channel, arg) => {
  try {
    N.reply(id, true, JSON.stringify((await invoke(channel, arg)) ?? null));
  } catch (e) {
    N.reply(id, false, JSON.stringify(String(e?.message || e)));
  }
};

// Leaving the app (Home button): save where the film got to.
window.__onyxPause = () => {
  const st = player.state;
  if (st?.kind === 'live') player.stop({ reason: 'background' }).catch(() => {});
  else if (st && !st.paused) player.command({ type: 'toggle-pause' }).catch(() => {});
  store.flushDocs?.();
};
window.__onyxStop = () => player.stop({ reason: 'user' });

// Channel ± and typed numbers during live TV, straight from the native side
// (android/…/FastZap.kt) — no round trip through the overlay page.
window.__onyxZap = (delta) => {
  if (player.state?.kind === 'live') player.command({ type: 'zap', delta: Number(delta) || 0 }).catch(() => {});
};
window.__onyxTune = (num) => {
  if (player.state?.kind === 'live') player.command({ type: 'jump-num', num: Number(num) }).catch(() => {});
};
