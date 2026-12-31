// Catalog + EPG service. Owns the worker thread, the on-disk caches, and the
// in-memory EPG index that the renderer and the OSD query via IPC.
import { Worker } from 'node:worker_threads';
import path from 'node:path';
import fsp from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { profileDir, readJson, writeJson, getCredentials, getSettings } from './store.js';
import { classifyChannel, homeCountryOf, normChannelName } from './artmatch.js';
import { ukOrder } from './ukchannels.js';
import { apiUrl, fetchJson, normVodInfo, normSeriesInfo, normShortEpg, authenticate, catchupStart, serverOffset } from './xtream.js';
import { nowNext, range, progObj } from './xmltv.js';
import { englishNameMap, translateNames, applyEnglishNames, matchGuideChannels } from './ai.js';
import { candidateFinder } from './epgmatch.js';

// Background work is reported for the "Updating…" pill (see sync.js).
let track = (label, p) => p;
export function setSyncTracker(t) {
  track = t.track;
}

const here = path.dirname(fileURLToPath(import.meta.url));
// Workers cannot be loaded from inside app.asar; electron-builder unpacks them.
const workerPath = path.join(here, 'workers', 'catalog-worker.js').replace('app.asar', 'app.asar.unpacked');

let worker = null;
let jobSeq = 0;
const jobs = new Map();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(workerPath);
  worker.on('message', (m) => {
    const job = jobs.get(m.id);
    if (!job) return;
    if (m.progress) return job.onProgress?.(m.progress);
    jobs.delete(m.id);
    m.ok ? job.resolve(m.result) : job.reject(new Error(m.error));
  });
  worker.on('error', (err) => {
    for (const j of jobs.values()) j.reject(err);
    jobs.clear();
    worker = null;
  });
  worker.on('exit', () => (worker = null));
  return worker;
}

function runJob(type, payload, onProgress) {
  return new Promise((resolve, reject) => {
    const id = ++jobSeq;
    jobs.set(id, { resolve, reject, onProgress });
    getWorker().postMessage({ id, type, ...payload });
  });
}

// ---------- catalog ----------
const memCatalog = new Map(); // profileId -> catalog
const memEpg = new Map(); // profileId -> {index, assign, offsets, unmatched, sources, guideChannels, fetchedAt}
const inflight = new Map();

const catalogFile = (pid) => path.join(profileDir(pid), 'catalog.json');
const logosFile = (pid) => path.join(profileDir(pid), 'logos.json');
const LOGO_TTL = 7 * 864e5;
const memLogos = new Map();
const logoJobs = new Map();

/**
 * The catalogue as the menus get it: channel logos applied, and film and series
 * names in English when the AI setting is on (Settings → Library → Claude).
 */
async function withLogos(pid, cat) {
  const names = await englishNameMap().catch(() => null);
  return applyEnglishNames(await withChannelLogos(pid, cat), names);
}

/** English names for titles not done yet, in the background; the menus update as it goes. */
export function refreshEnglish(pid, notify) {
  const cat = memCatalog.get(pid);
  if (!cat) return null;
  const push = async () => notify?.('catalog:updated', { profileId: pid, catalog: await withLogos(pid, memCatalog.get(pid)), silent: true });
  return track(
    'Translating titles into English',
    translateNames(cat, () => push())
  )
    .then((changed) => changed && push())
    .catch((e) => console.warn('[ai] titles:', e.message));
}

/** After the AI setting changes: refresh the names in every loaded catalogue. */
export async function reapplyEnglish(notify) {
  for (const pid of memCatalog.keys()) {
    notify?.('catalog:updated', { profileId: pid, catalog: await withLogos(pid, memCatalog.get(pid)), silent: true });
    refreshEnglish(pid, notify);
  }
}

/** Apply matched iptv-org logos to live channels according to the logo setting. */
async function withChannelLogos(pid, cat) {
  const settings = await getSettings();
  const mode = settings.logoSource || 'missing';
  const lg = memLogos.get(pid) || (await readJson(logosFile(pid), null));
  if (lg) memLogos.set(pid, lg);
  const map = mode === 'off' ? {} : lg?.map || {};
  const cats = lg?.cats || {};
  const home = lg?.home || homeCountryOf(cat.live.items);
  const catName = new Map((cat.live.categories || []).map((c) => [String(c.id), c.name]));
  const ep = memEpg.get(pid) || (await readJson(epgFile(pid), null));
  if (ep && !memEpg.has(pid)) memEpg.set(pid, ep);
  const assign = ep?.assign || {};
  const items = cat.live.items.map((it0) => {
    // The guide channel this channel was matched to (by name, Claude or by hand).
    // Channels with no guide id get a stand-in, so live now/next can be keyed by it.
    const g = assign[it0.id] || (it0.epg ? null : `sid:${it0.id}`);
    const it = g ? { ...it0, epg: g, guideId: it0.epg } : it0;
    const genre = classifyChannel({ name: it.name, catName: catName.get(String(it.cat)) || '', iptvCats: cats[it.id] || [], home });
    const u = map[it.id];
    if (!u) return { ...it, genre };
    return mode === 'prefer' || !it.icon ? { ...it, genre, icon: u, providerIcon: it.icon } : { ...it, genre };
  });
  // Channel order (Settings → Library): UK channels the Sky / Freeview way (BBC One 101,
  // ITV1 103 … Sky Sports 401 …), automatically for UK playlists, or the provider's own.
  const order = settings.liveOrder || 'auto';
  const uk = order === 'uk' || (order === 'auto' && home === 'GB');
  return {
    ...cat,
    live: {
      ...cat.live,
      items: uk ? ukOrder(items, { region: settings.guideRegion, catCountry: (it) => normChannelName(catName.get(String(it.cat)) || '').country }) : items,
    },
  };
}

/** Refresh the channel-logo match in the background when stale (or forced). */
export async function refreshLogos(pid, notify, { force = false } = {}) {
  if ((await getSettings()).logoSource === 'off') return null;
  const cat = memCatalog.get(pid);
  if (!cat) return null;
  const lg = memLogos.get(pid) || (await readJson(logosFile(pid), null));
  if (!force && lg?.v === 2 && Date.now() - lg.fetchedAt < LOGO_TTL && lg.total === cat.live.items.length) return lg;
  if (logoJobs.has(pid)) return logoJobs.get(pid);
  const job = track('Matching channel logos', runJob('logos', { items: cat.live.items.map(({ id, name, epg }) => ({ id, name, epg })) }))
    .then(async (res) => {
      memLogos.set(pid, res);
      await writeJson(logosFile(pid), res);
      notify?.('catalog:updated', { profileId: pid, catalog: await withLogos(pid, memCatalog.get(pid)), silent: true });
      return res;
    })
    .catch((e) => {
      console.warn('[logos]', e.message);
      return null;
    })
    .finally(() => logoJobs.delete(pid));
  logoJobs.set(pid, job);
  return job;
}
const epgFile = (pid) => path.join(profileDir(pid), 'epg.json');
// Guide fixes: { overrides: {streamId: key}, ai: {streamId: key|null}, aiTried: [streamId] }
const epgFixFile = (pid) => path.join(profileDir(pid), 'epg-fix.json');

export const FREEVIEW_GUIDE = 'https://raw.githubusercontent.com/dp247/Freeview-EPG/master/epg.xml';

/** Extra guide sources from settings: Freeview (preferred: accurate UK times) plus custom URLs. */
export function guideSources(settings) {
  const out = [];
  if (settings.guideFreeview !== false) out.push({ url: FREEVIEW_GUIDE, name: 'Freeview', preferred: true });
  for (const u of String(settings.guideUrls || '').split(/[\s,]+/))
    if (/^https?:\/\//i.test(u) && u !== FREEVIEW_GUIDE) out.push({ url: u, name: new URL(u).hostname, preferred: false });
  return out.slice(0, 6);
}

const memFix = new Map();
export async function getEpgFix(pid) {
  if (!memFix.has(pid)) memFix.set(pid, { overrides: {}, ai: {}, aiTried: [], ...(await readJson(epgFixFile(pid), {})) });
  return memFix.get(pid);
}
async function saveEpgFix(pid, fix) {
  memFix.set(pid, fix);
  await writeJson(epgFixFile(pid), fix);
}

async function fetchCatalog(pid, notify) {
  if (inflight.has(pid)) return inflight.get(pid);
  const p = (async () => {
    const creds = await getCredentials(pid);
    const cat = await runJob('catalog', { creds }, (pr) => notify?.('catalog:progress', pr));
    memCatalog.set(pid, cat);
    await writeJson(catalogFile(pid), cat);
    return cat;
  })().finally(() => inflight.delete(pid));
  inflight.set(pid, p);
  return p;
}

/**
 * Returns the catalog immediately from memory/disk when available. Stale caches
 * are returned at once and refreshed in the background (renderer gets
 * 'catalog:updated'); a missing cache is fetched synchronously.
 */
export async function loadCatalog(pid, opts = {}, notify) {
  const cat = await loadCatalogRaw(pid, opts, notify);
  setTimeout(() => refreshLogos(pid, notify), 3000);
  setTimeout(() => refreshEnglish(pid, notify), 5000);
  return withLogos(pid, cat);
}

async function loadCatalogRaw(pid, { force = false } = {}, notify) {
  const ttl = (await getSettings()).catalogTtlHours * 3600e3;
  if (force) return fetchCatalog(pid, notify);
  let cat = memCatalog.get(pid) || (await readJson(catalogFile(pid), null));
  if (cat) {
    memCatalog.set(pid, cat);
    if (Date.now() - cat.fetchedAt > ttl) {
      track('Updating playlist', fetchCatalog(pid, notify))
        .then(async (fresh) => {
          notify?.('catalog:updated', { profileId: pid, catalog: await withLogos(pid, fresh) });
          refreshEnglish(pid, notify); // names new since last time
        })
        .catch((e) => console.warn('[catalog] background refresh failed:', e.message));
    }
    return cat;
  }
  return fetchCatalog(pid, notify);
}

// ---------- EPG ----------
// memEpg is declared with memCatalog (used by the channel decoration above).
const epgInflight = new Map();

export async function loadEpg(pid, { force = false } = {}, notify) {
  const ttl = (await getSettings()).epgTtlHours * 3600e3;
  if (!force) {
    let epg = memEpg.get(pid) || (await readJson(epgFile(pid), null));
    if (epg && Date.now() - epg.fetchedAt < ttl) {
      memEpg.set(pid, epg);
      return { channels: Object.keys(epg.index).length, fetchedAt: epg.fetchedAt };
    }
    if (epg) memEpg.set(pid, epg); // serve stale while refreshing
  }
  if (!epgInflight.has(pid)) {
    const p = track(
      'Loading TV guide',
      (async () => {
        const creds = await getCredentials(pid);
        const cat = memCatalog.get(pid) || (await loadCatalogRaw(pid, {}, notify));
        const settings = await getSettings();
        const fix = await getEpgFix(pid);
        const items = cat.live.items.map(({ id, name, epg, archive }) => ({ id, name, epg, ...(archive ? { archive: true } : {}) }));
        const wanted = [...new Set(items.map((s) => s.epg).filter(Boolean))];
        const options = { wanted, items, overrides: fix.overrides, ai: fix.ai, region: settings.guideRegion, sources: guideSources(settings) };
        const epg = await runJob('epg', { creds, options }, (pr) => notify?.('epg:progress', pr));
        const doc = {
          index: epg.index,
          assign: epg.assign,
          offsets: epg.offsets,
          unmatched: epg.unmatched,
          sources: epg.sources,
          guideChannels: epg.guideChannels,
          fetchedAt: epg.fetchedAt,
        };
        memEpg.set(pid, doc);
        await writeJson(epgFile(pid), doc);
        notify?.('epg:updated', { profileId: pid });
        // Channels now point at their matched guide: refresh the menus' copy.
        if (memCatalog.get(pid)) notify?.('catalog:updated', { profileId: pid, catalog: await withLogos(pid, memCatalog.get(pid)), silent: true });
        epgAiMatch(pid, notify).catch((e) => console.warn('[epg] ai match:', e.message));
        return {
          channels: Object.keys(epg.index).length,
          fetchedAt: epg.fetchedAt,
          parsed: epg.parsed,
          matched: Object.keys(epg.assign).length,
          unmatched: epg.unmatched.length,
        };
      })()
    ).finally(() => epgInflight.delete(pid));
    epgInflight.set(pid, p);
  }
  return epgInflight.get(pid);
}

/**
 * Claude matches channels the names couldn't, once per channel (remembered in
 * epg-fix.json); when it finds any, the guide reloads to fetch their listings.
 */
async function epgAiMatch(pid, notify) {
  const ep = memEpg.get(pid);
  const fix = await getEpgFix(pid);
  const tried = new Set(fix.aiTried.map(String));
  const todo = (ep?.unmatched || []).filter((u) => !tried.has(String(u.id)) && u.cands?.length);
  if (!todo.length) return 0;
  const res = await track('Matching guide channels', matchGuideChannels(todo));
  if (!res) return 0;
  let found = 0;
  for (const u of todo) {
    if (!(String(u.id) in res)) continue;
    tried.add(String(u.id));
    if (res[String(u.id)]) {
      fix.ai[String(u.id)] = res[String(u.id)];
      found++;
    }
  }
  await saveEpgFix(pid, { ...fix, aiTried: [...tried].slice(-5000) });
  if (found) loadEpg(pid, { force: true }, notify).catch(() => {});
  return found;
}

/** TV guide status for Settings: sources, matched / unmatched channels, corrected guides. */
export async function epgStatus(pid) {
  const ep = memEpg.get(pid) || (await readJson(epgFile(pid), null));
  const fix = await getEpgFix(pid);
  if (!ep) return null;
  return {
    fetchedAt: ep.fetchedAt,
    sources: ep.sources || [],
    matched: Object.keys(ep.assign || {}).length,
    unmatched: (ep.unmatched || []).map(({ id, name }) => ({ id, name })),
    offsets: Object.entries(ep.offsets || {}).map(([key, ms]) => ({ key, minutes: Math.round(ms / 60000) })),
    fixed: Object.keys(fix.overrides).length,
    ai: Object.values(fix.ai).filter(Boolean).length,
  };
}

/** Guide channels for the "Fix guide for this channel" picker: best matches first, or a search. */
export async function epgCandidates(pid, { name = '', query = '', limit = 12 } = {}) {
  const ep = memEpg.get(pid) || (await readJson(epgFile(pid), null));
  const pool = (ep?.guideChannels || []).map(([id, n]) => ({ id, names: [n] }));
  const find = candidateFinder(pool);
  const srcName = (id) => {
    const m = /^s(\d+):/.exec(id);
    return m ? ep.sources?.[Number(m[1])]?.name || 'Extra guide' : 'Provider';
  };
  return find(query || name, limit).map((c) => ({ ...c, source: srcName(c.id), now: nowNext(ep.index?.[c.id]).now }));
}

/**
 * "Fix guide for this channel": key = a guide channel id, or null to undo (back to
 * automatic). Applies at once when that guide's listings are loaded, else reloads.
 */
export async function epgFixChannel(pid, streamId, key, notify) {
  const fix = await getEpgFix(pid);
  const sid = String(streamId);
  const overrides = { ...fix.overrides };
  if (key) overrides[sid] = String(key).toLowerCase();
  else delete overrides[sid];
  await saveEpgFix(pid, { ...fix, overrides });
  const ep = memEpg.get(pid);
  if (ep && key && ep.index?.[String(key).toLowerCase()]) {
    ep.assign = { ...ep.assign, [sid]: String(key).toLowerCase() };
    await writeJson(epgFile(pid), ep);
    notify?.('epg:updated', { profileId: pid });
    if (memCatalog.get(pid)) notify?.('catalog:updated', { profileId: pid, catalog: await withLogos(pid, memCatalog.get(pid)), silent: true });
    return { applied: true };
  }
  loadEpg(pid, { force: true }, notify).catch(() => {});
  return { applied: false };
}

// Live now/next from the provider's own API for channels the guide has nothing on now.
const liveCache = new Map(); // `${pid}:${streamId}` → { at, v }
export async function epgLive(pid, streamIds = []) {
  const out = {};
  const todo = [];
  for (const id of streamIds.slice(0, 40)) {
    const c = liveCache.get(`${pid}:${id}`);
    if (c && Date.now() - c.at < 10 * 60e3 && (!c.v.now || c.v.now.stop > Date.now())) out[id] = c.v;
    else todo.push(id);
  }
  await Promise.all(
    todo.slice(0, 8).map(async (id) => {
      try {
        const list = (await shortEpg(pid, id, 3)).filter((p) => p.stop > Date.now());
        const t = Date.now();
        const v = { now: list[0]?.start <= t ? list[0] : null, next: list[0]?.start <= t ? list[1] || null : list[0] || null, live: true };
        liveCache.set(`${pid}:${id}`, { at: Date.now(), v });
        out[id] = v;
      } catch {
        liveCache.set(`${pid}:${id}`, { at: Date.now(), v: { now: null, next: null } });
      }
    })
  );
  return out;
}

/** Now/next for many channels at once (used by channel lists & OSD banner). */
export function epgNowNext(pid, epgIds, at = Date.now()) {
  const idx = memEpg.get(pid)?.index;
  const out = {};
  if (!idx) return out;
  for (const id of epgIds) {
    if (!id) continue;
    const r = nowNext(idx[id.toLowerCase()], at);
    if (r.now || r.next) out[id] = r;
  }
  return out;
}

export function epgRange(pid, epgId, from = Date.now(), limit = 12) {
  const idx = memEpg.get(pid)?.index;
  return idx && epgId ? range(idx[epgId.toLowerCase()], from, limit) : [];
}

/** Full schedules for many channels within [from, to] (TV-guide grid). */
export function epgGrid(pid, epgIds, from, to) {
  const idx = memEpg.get(pid)?.index;
  const out = {};
  for (const id of epgIds) {
    const list = idx?.[String(id).toLowerCase()];
    out[id] = list ? list.filter((p) => p[1] > from && p[0] < to).map(progObj) : [];
  }
  return out;
}

/**
 * Ask ONYX "what's on": programmes whose title or description has any of `keywords`,
 * overlapping [from, to] (default: now → +12 h), soonest first. → [{ epgId, start, stop, title, desc }]
 */
export function epgSearch(pid, { keywords = [], from = Date.now(), to = null, limit = 40 } = {}) {
  const idx = memEpg.get(pid)?.index;
  if (!idx) return [];
  const words = keywords.map((k) => String(k).toLowerCase().trim()).filter(Boolean);
  const end = to || from + 12 * 3600e3;
  const out = [];
  for (const [epgId, list] of Object.entries(idx)) {
    for (const p of list) {
      if (p[1] <= from || p[0] >= end) continue;
      const text = `${p[2] || ''} ${p[3] || ''}`.toLowerCase();
      if (words.length && !words.some((w) => text.includes(w))) continue;
      out.push({ epgId, ...progObj(p) });
    }
  }
  out.sort((a, b) => a.start - b.start);
  return out.slice(0, limit);
}

// ---------- catch-up ----------

const clocks = new Map(); // pid → { at, tz, offsetMs }
/** The provider's clock (time zone, or offset from ours), cached for 6 h. */
async function serverClock(pid) {
  const c = clocks.get(pid);
  if (c && Date.now() - c.at < 6 * 3600e3) return c;
  let v = { tz: null, offsetMs: 0 };
  try {
    const { server } = await authenticate(await getCredentials(pid));
    v = { tz: server.timezone || null, offsetMs: serverOffset(server.timeNow) };
  } catch {
    /* fall back to UTC */
  }
  clocks.set(pid, { ...v, at: Date.now() });
  return v;
}

/**
 * A playable catch-up item for a programme on a channel with catch-up: a past
 * one, or the one on now (from its start). Throws a plain message if it can't be.
 */
export async function catchupItem(pid, channel, prog) {
  if (!channel?.archive) throw new Error('This channel doesn’t keep programmes to watch again');
  const now = Date.now();
  if (!prog || !(prog.start < now)) throw new Error('That programme hasn’t started yet');
  const days = channel.archiveDays || 7;
  if (prog.start < now - days * 864e5) throw new Error(`Your provider keeps ${days} day${days > 1 ? 's' : ''} of this channel`);
  const clock = await serverClock(pid);
  // Up to the end of the programme (a few minutes over, as guides run late).
  const minutes = Math.max(1, Math.ceil((Math.max(prog.stop, prog.start + 60e3) - prog.start) / 60000) + 5);
  return {
    kind: 'catchup',
    id: channel.id,
    name: prog.title || channel.name,
    channelName: channel.name,
    icon: channel.icon,
    epg: channel.epg,
    start: prog.start,
    stop: prog.stop,
    desc: prog.desc || '',
    minutes,
    startStr: catchupStart(prog.start, clock),
  };
}

export async function shortEpg(pid, streamId, limit = 6) {
  const creds = await getCredentials(pid);
  const data = await fetchJson(apiUrl(creds, 'get_short_epg', { stream_id: streamId, limit }), {
    timeoutMs: 10000,
  });
  return normShortEpg(data);
}

// ---------- details (small payloads, LRU-ish memory cache) ----------
const detailCache = new Map();
async function cached(key, fn) {
  if (detailCache.has(key)) return detailCache.get(key);
  const v = await fn();
  detailCache.set(key, v);
  if (detailCache.size > 400) detailCache.delete(detailCache.keys().next().value);
  return v;
}

export function vodInfo(pid, item) {
  return cached(`${pid}:vod:${item.id}`, async () => {
    const creds = await getCredentials(pid);
    return normVodInfo(await fetchJson(apiUrl(creds, 'get_vod_info', { vod_id: item.id })), item);
  });
}

export function seriesInfo(pid, item) {
  return cached(`${pid}:series:${item.id}`, async () => {
    const creds = await getCredentials(pid);
    return normSeriesInfo(await fetchJson(apiUrl(creds, 'get_series_info', { series_id: item.id })), item);
  });
}

export async function clearCaches(pid) {
  memCatalog.delete(pid);
  memEpg.delete(pid);
  memLogos.delete(pid);
  await fsp.rm(logosFile(pid), { force: true });
  detailCache.clear();
  await Promise.all([fsp.rm(catalogFile(pid), { force: true }), fsp.rm(epgFile(pid), { force: true })]);
}

export function shutdownWorker() {
  worker?.terminate();
  worker = null;
}
