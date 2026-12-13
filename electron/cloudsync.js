// Resume anywhere: watch progress, favourites and reminders shared by a household's
// ONYX devices through Supabase (project "ONYX Sync"). No accounts: devices that
// share the household's sync code (Settings → System → Sync across devices) share
// data, per playlist (provider account) and household profile. The database keeps
// sha256(code) and only answers through two functions (onyx_sync_push / _pull);
// the key below is Supabase's publishable key, meant to ship inside apps.
// Order each time: push this device's changes, then pull everyone's, then apply.
import path from 'node:path';
import { dataDir, readJson, writeJson, getSettings, getDoc, setDoc, listProfiles, getActiveViewer, loadViewers } from './store.js';
import { SYNC_DOCS, syncScope, toEntries, fromEntries, localChanges, applyRemote, snapAfterPush, validSyncCode, cleanSyncCode } from './syncmerge.js';

const URL_BASE = process.env.ONYX_SYNC_URL || 'https://oqxkqxakgyyolthreuod.supabase.co';
const KEY = process.env.ONYX_SYNC_KEY || 'sb_publishable_2ze6lKXE84Rxl7cpJtXK7g_2F9NEzCq';
const TIMEOUT_MS = 15000;

const stateFile = () => path.join(dataDir(), 'cloudsync.json');
let state = null;
let running = null;

async function load() {
  state ??= await readJson(stateFile(), {}).catch(() => ({}));
  state.scopes ??= {};
  return state;
}

async function rpc(fn, body) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${URL_BASE}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`Sync server: HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

/** Which account and household profile this device syncs as (shown in Settings). */
export async function syncIdentity(profileId) {
  const { list } = await listProfiles();
  const p = list.find((x) => x.id === profileId);
  if (!p) return null;
  const vid = getActiveViewer();
  const viewer = vid === 'main' ? 'main' : (await loadViewers()).list?.find((v) => v.id === vid)?.name || vid;
  return { username: String(p.username || '').trim(), viewer };
}

async function scopeFor(profileId) {
  const id = await syncIdentity(profileId);
  return id ? syncScope(id) : null;
}

/**
 * Sync one playlist (the active household profile) now. → { ok, changed: [docs], at }
 * or { off: true } without a code. Calls overlap safely (one at a time).
 */
export function syncNow(profileId) {
  running ??= run(profileId).finally(() => (running = null));
  return running;
}

async function run(profileId) {
  const code = cleanSyncCode((await getSettings()).syncCode);
  if (!validSyncCode(code) || !profileId) return { off: true };
  const scope = await scopeFor(profileId);
  if (!scope) return { off: true };
  const st = await load();
  const sc = (st.scopes[scope] ??= { seq: 0, snap: {} });

  // 1. This device's changes since the last sync.
  const maps = {};
  const push = [];
  for (const doc of SYNC_DOCS) {
    const data = await getDoc(profileId, doc).catch(() => ({}));
    maps[doc] = { data, map: toEntries(doc, data) };
    push.push(...localChanges(doc, maps[doc].map, sc.snap[doc] || {}));
  }
  for (let i = 0; i < push.length; i += 400) {
    const part = push.slice(i, i + 400);
    await rpc('onyx_sync_push', { p_code: code, p_scope: scope, p_entries: part });
  }
  for (const doc of SYNC_DOCS)
    sc.snap[doc] = snapAfterPush(
      sc.snap[doc] || {},
      push.filter((e) => e.doc === doc)
    );

  // 2. Everyone's changes since we last looked (ours come back too and are no-ops).
  const changed = [];
  let since = sc.seq || 0;
  for (let page = 0; page < 10; page++) {
    const rows = await rpc('onyx_sync_pull', { p_code: code, p_scope: scope, p_since: since });
    if (!Array.isArray(rows) || !rows.length) break;
    for (const doc of SYNC_DOCS) {
      const r = applyRemote(doc, maps[doc].map, sc.snap[doc] || {}, rows);
      maps[doc].map = r.map;
      sc.snap[doc] = r.snap;
      if (r.changed && !changed.includes(doc)) changed.push(doc);
    }
    since = rows[rows.length - 1].seq;
    if (rows.length < 2000) break;
  }
  sc.seq = since;
  for (const doc of changed) await setDoc(profileId, doc, fromEntries(doc, maps[doc].map, maps[doc].data));
  sc.at = Date.now();
  await writeJson(stateFile(), st).catch(() => {});
  return { ok: true, changed, at: sc.at, pushed: push.length };
}

/** When this device last synced the active playlist (for Settings). */
export async function lastSync(profileId) {
  const scope = await scopeFor(profileId).catch(() => null);
  return scope ? (await load()).scopes[scope]?.at || null : null;
}

/** Forget sync state (after "Stop syncing" or a new code): the next sync starts afresh. */
export async function resetSync() {
  state = { scopes: {} };
  await writeJson(stateFile(), state).catch(() => {});
}
