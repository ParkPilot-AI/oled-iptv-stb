// "Complete the Collection" (Home): you watched part of a film series and the next
// part you haven't seen is in your playlist. TMDB collections (electron/discover.js).
import { useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import { useStore } from './store.js';
import { matchMixed } from './discover.js';

const done = new Map(); // movie id → [next items] (for this session)

/** The watched films to look at: most recent first, at most `max`. */
export function watchedFilms(progress, max = 12) {
  return Object.values(progress || {})
    .filter((p) => p.watched && p.item?.kind === 'movie')
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, max)
    .map((p) => p.item);
}

/**
 * From a collection's parts (in release order, matched to the playlist): the first
 * one not watched yet, after the one you watched. → item or null.
 */
export function nextInCollection(parts, watchedIds) {
  let seenWatched = false;
  for (const p of parts) {
    if (watchedIds.has(p.id)) seenWatched = true;
    else if (seenWatched) return p;
  }
  // Watched a later part only: offer the first unwatched earlier one.
  return parts.find((p) => !watchedIds.has(p.id)) || null;
}

async function lookup(film, catalog, watchedIds) {
  const it = catalog?.vod?.items?.find((x) => x.id === film.id) || film;
  let tmdbId = it.tmdbId;
  if (!tmdbId) tmdbId = (await api.invoke('art:get', { kind: 'movie', id: it.id, name: it.name, year: it.year }).catch(() => null))?.tmdbId;
  if (!tmdbId) return null;
  const det = await api.invoke('discover:details', { kind: 'movie', tmdbId }).catch(() => null);
  if (!det?.collection) return null;
  const c = await api.invoke('discover:collection', { id: det.collection.id }).catch(() => null);
  if (!c?.parts?.length) return null;
  const parts = matchMixed(
    c.parts.map((p) => ({ ...p, kind: 'movie' })),
    catalog,
    { limit: 20 }
  );
  const next = nextInCollection(parts, watchedIds);
  return next ? { ...next, reason: `Next in ${c.name}` } : null;
}

export function useCompleteCollections() {
  const on = useStore((s) => !!s.settings?.tmdbKey && s.settings?.artSource !== 'off');
  const progress = useStore((s) => s.progressShown);
  const catalog = useStore((s) => s.catalog);
  const films = useMemo(() => watchedFilms(progress), [progress]);
  const sig = films.map((f) => f.id).join(',');
  const [items, setItems] = useState([]);
  useEffect(() => {
    if (!on || !films.length || !catalog) return setItems([]);
    let alive = true;
    const watchedIds = new Set(
      Object.values(progress)
        .filter((p) => p.watched && p.item?.kind === 'movie')
        .map((p) => p.item.id)
    );
    (async () => {
      const out = [];
      const seen = new Set();
      for (const f of films) {
        if (!done.has(f.id)) done.set(f.id, await lookup(f, catalog, watchedIds).catch(() => null));
        const n = done.get(f.id);
        if (n && !watchedIds.has(n.id) && !seen.has(n.id)) {
          seen.add(n.id);
          out.push(n);
        }
      }
      if (alive) setItems(out);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, sig, catalog]);
  return items;
}
