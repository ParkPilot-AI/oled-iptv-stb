// Sync across devices, menus side: runs a sync when a playlist opens, every minute,
// after playback stops and shortly after a favourite changes; reloads what another
// device changed. The work happens in electron/cloudsync.js.
import { useEffect } from 'react';
import { api } from './api.js';
import { getState, setState, useStore, view, progressPatch } from './store.js';

let favTimer = null;

export async function syncNow() {
  const s = getState();
  if (!s.profileId || !s.settings?.syncCode) return null;
  const r = await api.invoke('cloudsync:now', { profileId: s.profileId }).catch(() => null);
  if (r?.changed?.length && getState().profileId === s.profileId) await reloadDocs(s.profileId, r.changed);
  if (r?.ok) setState({ syncAt: r.at });
  return r;
}

async function reloadDocs(pid, docs) {
  const patch = {};
  if (docs.includes('progress'))
    Object.assign(patch, progressPatch((await api.invoke('doc:get', { profileId: pid, name: 'progress' }).catch(() => null)) || {}));
  if (docs.includes('favorites')) {
    const favs = await api.invoke('doc:get', { profileId: pid, name: 'favorites' }).catch(() => null);
    Object.assign(patch, view(getState().catalogRaw, favs || {}));
  }
  if (docs.includes('reminders')) patch.reminders = (await api.invoke('doc:get', { profileId: pid, name: 'reminders' }).catch(() => null))?.list || [];
  setState(patch);
}

/** A favourite changed: sync a few seconds later (several changes go together). */
export function syncSoon(ms = 5000) {
  clearTimeout(favTimer);
  favTimer = setTimeout(syncNow, ms);
}

/** Mounted once in App. */
export function useCloudSync() {
  const pid = useStore((s) => s.profileId);
  const on = useStore((s) => !!s.settings?.syncCode);
  const ready = useStore((s) => s.boot === 'ready');
  const favs = useStore((s) => s.favoritesAll);
  const reminders = useStore((s) => s.reminders);
  // Favourites or reminders changed here: send them soon.
  useEffect(() => {
    if (pid && on && ready) syncSoon();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [favs, reminders]);
  useEffect(() => {
    if (!pid || !on || !ready) return;
    syncNow();
    const t = setInterval(syncNow, 60000);
    const off = api.on('player:closed', () => setTimeout(syncNow, 1500));
    return () => {
      clearInterval(t);
      off();
    };
  }, [pid, on, ready]);
}
