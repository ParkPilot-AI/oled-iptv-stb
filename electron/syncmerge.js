// Pure parts of cloud sync (electron/cloudsync.js): turning ONYX's documents into
// keyed entries, finding what changed since the last sync, and applying entries
// from other devices. Every entry carries `at` (ms); the newer change wins. A
// deleted entry is sent as value null. Tested in test/cloudsync.test.mjs.
import crypto from 'node:crypto';

export const SYNC_DOCS = ['progress', 'favorites', 'reminders'];
const KINDS = ['live', 'movie', 'series'];

/** A household's sync code: 25 letters/digits (≈ 125 bits), shown in groups of 5. */
export function newSyncCode(rand = crypto.randomBytes) {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
  const b = rand(25);
  return Array.from(b, (x) => A[x % 32]).join('');
}
export const cleanSyncCode = (s) =>
  String(s || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
export const showSyncCode = (s) => cleanSyncCode(s).replace(/(.{5})(?=.)/g, '$1-');
export const validSyncCode = (s) => /^[A-Z0-9]{20,64}$/.test(cleanSyncCode(s));

/**
 * Same playlist (provider account) and household profile on every device.
 * The account is the provider username, not the server address: providers hand
 * out several addresses for one account (http/https, ports, backup domains), and
 * devices set up with different ones must still share. (2.15.1; before that the
 * address was part of it, which split devices that typed it differently.)
 */
export function syncScope({ username, viewer }) {
  const user = String(username || '')
    .trim()
    .toLowerCase();
  const who = String(viewer || 'main')
    .trim()
    .toLowerCase();
  return crypto.createHash('sha256').update(`v2|${user}|${who}`).digest('hex').slice(0, 40);
}

const hash = (v) =>
  crypto
    .createHash('sha1')
    .update(JSON.stringify(v ?? null))
    .digest('hex')
    .slice(0, 16);

/** A document → { key: value } (favourites lists become kind:id entries, reminders by programme). */
export function toEntries(doc, data) {
  const out = {};
  if (doc === 'progress') {
    for (const [k, v] of Object.entries(data || {})) if (v && typeof v === 'object') out[k] = v;
  } else if (doc === 'favorites') {
    for (const kind of KINDS) (data?.[kind] || []).forEach((it, i) => it && (out[`${kind}:${it.id}`] = { kind, item: it, i }));
  } else if (doc === 'reminders') {
    for (const r of data?.list || []) if (r) out[`${String(r.epgId || '').toLowerCase()}|${r.start}`] = r;
  }
  return out;
}

/** { key: value } → the document's own shape. */
export function fromEntries(doc, map, prev = {}) {
  if (doc === 'progress') return { ...map };
  if (doc === 'favorites') {
    const out = { ...prev, live: [], movie: [], series: [] };
    const list = Object.values(map).sort((a, b) => (a.i ?? 0) - (b.i ?? 0));
    for (const f of list) if (KINDS.includes(f.kind)) out[f.kind].push(f.item);
    return out;
  }
  return { ...prev, list: Object.values(map) };
}

/** When an entry last changed on this device, as far as we can tell. */
const localAt = (doc, value) => (doc === 'progress' ? Number(value?.updatedAt) || 0 : 0);

/**
 * Local changes since the last sync (`snap`: { key: { h, at } }) → entries to push.
 * New or changed values get `now`, except progress, which has its own time;
 * keys that disappeared are sent as deletions.
 */
export function localChanges(doc, map, snap = {}, now = Date.now()) {
  const out = [];
  for (const [key, value] of Object.entries(map)) {
    const h = hash(value);
    const s = snap[key];
    if (s && s.h === h) continue;
    // Progress carries its own time (so an old position on a second TV can't beat a
    // newer one from the first); other documents get the time of this sync.
    const own = localAt(doc, value);
    out.push({ doc, key, value, at: own > 0 ? own : Math.max(now, (s?.at || 0) + 1) });
  }
  for (const key of Object.keys(snap)) if (!(key in map) && snap[key].h !== 'deleted') out.push({ doc, key, value: null, at: Math.max(now, snap[key].at + 1) });
  return out;
}

/**
 * Apply entries from other devices to a local map (newer than what we last saw
 * for that key wins). → { map, snap, changed }
 */
export function applyRemote(doc, map, snap = {}, entries = []) {
  const m = { ...map };
  const s = { ...snap };
  let changed = false;
  for (const e of entries) {
    if (e.doc !== doc) continue;
    const mine = s[e.key];
    const localNewer = mine && mine.at >= e.at && (mine.h === hash(m[e.key]) || !(e.key in m)) ? true : false;
    // Progress: a newer local position also wins (it has its own time).
    if (localNewer || (doc === 'progress' && m[e.key] && localAt(doc, m[e.key]) > e.at)) continue;
    if (e.value == null) {
      if (e.key in m) {
        delete m[e.key];
        changed = true;
      }
      s[e.key] = { h: 'deleted', at: e.at };
    } else {
      if (hash(m[e.key]) !== hash(e.value)) changed = true;
      m[e.key] = e.value;
      s[e.key] = { h: hash(e.value), at: e.at };
    }
  }
  return { map: m, snap: s, changed };
}

/** The snapshot after pushing `entries` (what this device has now told the cloud). */
export function snapAfterPush(snap, entries) {
  const s = { ...snap };
  for (const e of entries) s[e.key] = { h: e.value == null ? 'deleted' : hash(e.value), at: e.at };
  return s;
}
