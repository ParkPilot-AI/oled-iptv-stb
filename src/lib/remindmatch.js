// Pure parts of reminders (src/lib/reminders.js): keys, which listings are sport,
// team matches, and which reminders are due. No store imports (the overlay uses them).

/** One reminder per programme: channel guide id + start time. */
export const reminderKey = (r) => `${String(r.epgId || '').toLowerCase()}|${r.start}`;

const SPORT =
  /\b(v|vs|versus)\b|\b(football|soccer|match|league|cup|premier|championship|rugby|cricket|tennis|golf|f1|formula ?1|grand prix|motogp|boxing|ufc|darts|snooker|nba|nfl|nhl|mlb|live)\b/i;

/** A guide listing that looks like sport (so "Made in Chelsea" isn't a Chelsea match). */
export function isSportListing(title, desc = '') {
  return SPORT.test(`${title || ''} ${desc || ''}`);
}

/** Team names from the setting: "Arsenal, England rugby" → ['arsenal', 'england rugby']. */
export function parseTeams(text) {
  return String(text || '')
    .split(/[,;\n]+/)
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length >= 3)
    .slice(0, 12);
}

/** Guide search results that are a match for one of the teams (sport listings only). */
export function teamMatches(progs, teams) {
  if (!teams?.length) return [];
  return (progs || []).filter((p) => {
    const text = `${p.title || ''} ${p.desc || ''}`.toLowerCase();
    return teams.some((t) => text.includes(t)) && isSportListing(p.title, p.desc);
  });
}

/** Reminders that are due: starting within `leadMs` (or already started, not ended), not yet shown. */
export function dueReminders(list, now = Date.now(), leadMs = 2 * 60e3) {
  return (list || []).filter((r) => !r.shown && r.start - now <= leadMs && r.stop > now);
}

/** Drop reminders for programmes that have finished. */
export function pruneReminders(list, now = Date.now()) {
  return (list || []).filter((r) => r.stop > now);
}

/** The channel a reminder is for, from a list of live channels (by guide id). */
export function channelForReminder(r, channels) {
  const id = String(r.epgId || '').toLowerCase();
  const list = (channels || []).filter((c) => String(c.epg || '').toLowerCase() === id);
  if (!list.length) return channels?.find((c) => c.id === r.channelId) || null;
  return list.find((c) => c.id === r.channelId) || list[0];
}
