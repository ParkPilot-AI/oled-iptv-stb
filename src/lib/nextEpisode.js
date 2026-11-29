// "Watch the next episode": after an episode is finished, its next one (same
// season, or the first of the next season) is put at the front of Continue
// Watching as "Up next". The player does this when it knows the next episode;
// this covers the rest (e.g. an episode played on its own).

/** The episode after `ep` in a series' full episode list, or null (last one). */
export function nextEpisodeIn(list, ep) {
  const i = list.findIndex((e) => String(e.id) === String(ep.id));
  return i >= 0 && i + 1 < list.length ? list[i + 1] : null;
}

/** Progress with `next` added as "up next" — unless it's already started or watched. */
export function withUpNext(progress, next, now = Date.now()) {
  const key = `episode:${next.id}`;
  const cur = progress[key];
  if (cur && (cur.pos > 0 || cur.watched || cur.upNext)) return null;
  return { ...progress, [key]: { key, pos: 0, dur: 0, watched: false, upNext: true, updatedAt: now + 1, item: next } };
}

/** "S01 • E04" style label used in toasts. */
export const epShort = (e) => `S${String(e.season).padStart(2, '0')} • E${String(e.episode).padStart(2, '0')}`;
