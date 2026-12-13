// Programme reminders: set one on a programme in the TV guide (OK on a programme
// that hasn't started) or in Ask ONYX's "what's on" list; your teams' matches are
// added by themselves (Settings → General → Sport reminders). When a programme is
// about to start: a prompt in the menus, or a banner over what you're watching
// (OK switches). Kept per playlist ("reminders" document).
import { useEffect } from 'react';
import { api } from './api.js';
import { getState, setState, toast, openItem, useStore } from './store.js';
import { reminderKey, dueReminders, pruneReminders, parseTeams, teamMatches, channelForReminder } from './remindmatch.js';
import { clock } from './format.js';

export { reminderKey, channelForReminder } from './remindmatch.js';

async function save(list) {
  setState({ reminders: list });
  const pid = getState().profileId;
  if (pid) await api.invoke('doc:set', { profileId: pid, name: 'reminders', data: { list } }).catch(() => {});
}

export async function loadReminders() {
  const pid = getState().profileId;
  if (!pid) return [];
  const d = await api.invoke('doc:get', { profileId: pid, name: 'reminders' }).catch(() => null);
  const list = pruneReminders(d?.list || []);
  setState({ reminders: list });
  return list;
}

export const isReminded = (list, epgId, start) => (list || []).some((r) => reminderKey(r) === reminderKey({ epgId, start }));

/** Set or clear a reminder for a programme on a channel. → true if it's now set. */
export async function toggleReminder(prog, channel) {
  const list = getState().reminders || [];
  const r = { epgId: channel.epg, channelId: channel.id, channelName: channel.name, title: prog.title, start: prog.start, stop: prog.stop };
  if (!r.epgId) {
    toast('No guide for this channel, so no reminder');
    return false;
  }
  const k = reminderKey(r);
  if (list.some((x) => reminderKey(x) === k)) {
    await save(list.filter((x) => reminderKey(x) !== k));
    toast(`Reminder removed: ${r.title}`);
    return false;
  }
  await save([...list, r]);
  toast(`Reminder set: ${r.title} · ${clock(r.start)} on ${r.channelName}`);
  return true;
}

/** Your teams' matches in the next 36 hours → reminders (marked auto). */
async function addTeamMatches() {
  const s = getState();
  const teams = parseTeams(s.settings?.sportTeams);
  if (!teams.length || !s.profileId) return;
  const progs = await api
    .invoke('epg:search', { profileId: s.profileId, keywords: teams, from: Date.now(), to: Date.now() + 36 * 3600e3, limit: 200 })
    .catch(() => []);
  const matches = teamMatches(progs, teams);
  if (!matches.length) return;
  const live = s.catalog?.live?.items || [];
  const list = getState().reminders || [];
  const have = new Set(list.map(reminderKey));
  const add = [];
  for (const p of matches) {
    const ch = channelForReminder({ epgId: p.epgId }, live);
    if (!ch) continue;
    // The same match on several channels: one reminder (the first channel).
    const r = { epgId: p.epgId, channelId: ch.id, channelName: ch.name, title: p.title, start: p.start, stop: p.stop, auto: true };
    const dupe = [...list, ...add].some((x) => x.title === r.title && x.start === r.start);
    if (!have.has(reminderKey(r)) && !dupe) add.push(r);
  }
  if (add.length) await save([...list, ...add]);
}

async function tick() {
  const s = getState();
  if (!s.profileId || s.sleeping) return;
  const list = s.reminders || [];
  const due = dueReminders(list);
  if (!due.length) {
    if (list.length && pruneReminders(list).length !== list.length) await save(pruneReminders(list));
    return;
  }
  await save(list.map((r) => (due.includes(r) ? { ...r, shown: true } : r)));
  const r = due[0];
  // Watching full screen: a banner in the player overlay; otherwise a prompt here.
  if (s.playerFull) api.invoke('reminder:osd', r).catch(() => {});
  else setState({ reminderDue: r });
}

/** Watch a reminder's channel now (from the menus' prompt or the overlay). */
export function watchReminder(r) {
  setState({ reminderDue: null });
  const live = getState().catalog?.live?.items || [];
  const ch = channelForReminder(r, live);
  if (ch) openItem(ch, live);
  else toast('That channel isn’t in your playlist any more');
}

/** Runs in App: loads this playlist's reminders, checks every 20 s, team matches every 15 min. */
export function useReminders() {
  const pid = useStore((st) => st.profileId);
  const hasCatalog = useStore((st) => !!st.catalog);
  useEffect(() => {
    if (!pid) return;
    let alive = true;
    let lastTeams = 0;
    const run = async () => {
      if (!alive) return;
      if (getState().catalog && Date.now() - lastTeams > 15 * 60e3) {
        lastTeams = Date.now();
        await addTeamMatches().catch(() => {});
      }
      await tick().catch(() => {});
    };
    loadReminders().then(run);
    const t = setInterval(run, 20000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [pid, hasCatalog]);
  useEffect(() => api.on('reminder:watch', (r) => watchReminder(r)), []);
}
