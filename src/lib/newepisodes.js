// New episodes of series you watch: the provider updated a series after you last
// watched it (its "last modified" time), and it now has episodes after the last one
// you watched. Checked against the series' episode list, so a changed poster or
// description doesn't count. → Home "New Episodes" row and a one-off toast.
import { useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import { getState, useStore, toast } from './store.js';

// ---------- pure (test/newepisodes.test.mjs) ----------

const order = (e) => (Number(e.season) || 0) * 10000 + (Number(e.episode) || 0);

/** Per series you've watched: the last episode reached and when. → [{ seriesId, last, at }] */
export function watchedSeries(progress) {
  const by = new Map();
  for (const p of Object.values(progress || {})) {
    const e = p.item;
    if (e?.kind !== 'episode' || e.seriesId == null) continue;
    if (!p.watched && !(p.pos > 60)) continue;
    const cur = by.get(e.seriesId);
    if (!cur || order(e) > order(cur.last)) by.set(e.seriesId, { seriesId: e.seriesId, last: e, at: Math.max(cur?.at || 0, p.updatedAt || 0) });
    else cur.at = Math.max(cur.at, p.updatedAt || 0);
  }
  return [...by.values()];
}

/** Series updated by the provider since you last watched them (cheap first pass). */
export function updatedSince(watched, seriesItems) {
  const byId = new Map((seriesItems || []).map((s) => [s.id, s]));
  return watched
    .map((w) => ({ ...w, series: byId.get(w.seriesId) }))
    .filter((w) => w.series && w.series.added && w.series.added * 1000 > w.at + 60e3)
    .sort((a, b) => b.series.added - a.series.added);
}

/** Episodes after `last` in a series' info (seasons → episodes). */
export function episodesAfter(info, last) {
  const all = (info?.seasons || []).flatMap((s) => s.episodes || []);
  return all.filter((e) => order(e) > order(last)).sort((a, b) => order(a) - order(b));
}

// ---------- hook ----------

const checked = new Map(); // `${seriesId}:${added}` → result or null (this session)

export function useNewEpisodes(max = 8) {
  const progress = useStore((s) => s.progressShown);
  const catalog = useStore((s) => s.catalog);
  const pid = useStore((s) => s.profileId);
  const candidates = useMemo(() => updatedSince(watchedSeries(progress), catalog?.series?.items).slice(0, max), [progress, catalog, max]);
  const sig = candidates.map((c) => `${c.seriesId}:${c.series.added}`).join(',');
  const [items, setItems] = useState([]);
  useEffect(() => {
    if (!candidates.length || !pid) return setItems([]);
    let alive = true;
    (async () => {
      const out = [];
      for (const c of candidates) {
        const k = `${c.seriesId}:${c.series.added}`;
        if (!checked.has(k)) {
          const info = await api
            .invoke('series:info', { profileId: pid, item: { id: c.series.id, name: c.series.name, icon: c.series.icon } })
            .catch(() => null);
          const after = info ? episodesAfter(info, c.last) : [];
          checked.set(k, after.length ? { next: after[0], count: after.length } : null);
        }
        const r = checked.get(k);
        if (r) {
          const label = `S${r.next.season}E${r.next.episode}`;
          out.push({ ...c.series, reason: r.count > 1 ? `${r.count} new · from ${label}` : `New: ${label}` });
        }
      }
      if (!alive) return;
      setItems(out);
      announce(out, pid);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, pid]);
  return items;
}

/** One toast per series update (remembered per playlist). */
async function announce(items, pid) {
  if (!items.length) return;
  const seen = (await api.invoke('doc:get', { profileId: pid, name: 'new-episodes' }).catch(() => null)) || {};
  const fresh = items.filter((it) => seen[it.id] !== it.added);
  if (!fresh.length || getState().profileId !== pid) return;
  toast(fresh.length === 1 ? `New episodes of ${fresh[0].name}` : `New episodes of ${fresh.length} series you watch`, 4000);
  const next = { ...seen };
  for (const it of fresh) next[it.id] = it.added;
  await api.invoke('doc:set', { profileId: pid, name: 'new-episodes', data: next }).catch(() => {});
}
