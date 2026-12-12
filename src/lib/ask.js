// Ask ONYX: a spoken or typed request → the right thing on screen.
//   Voice: the system recogniser on Android (Shield / Google TV: the remote's mic),
//   or the phone (its keyboard's mic) on Fire TV, the box and desktops.
//   Understanding: Claude (electron/ai.js ask → aiText.js parseAskReply), with the
//   words as a plain search when there's no AI key.
//   Results only ever point at what the provider carries.
import { api } from './api.js';
import { getState, setState, openItem, play, watchNow } from './store.js';
import { matchMixed } from './discover.js';
import { findChannel, findTitle, guideRows, withinMinutes, localIso } from './askmatch.js';

export { findChannel, findTitle, guideRows, withinMinutes, playingContext, localIso, chanKey } from './askmatch.js';

// ---------- the panel's state (store: ask) ----------
// ask: null (closed) | { phase: 'idle' | 'listening' | 'thinking' | 'result', heard, result, error }

export const voiceAvailable = () => {
  try {
    return !!window.OnyxNative?.voiceAvailable?.();
  } catch {
    return false;
  }
};

/** Open the panel; listen straight away where there's a microphone. */
export function openAsk({ listen = true } = {}) {
  const canListen = listen && voiceAvailable();
  setState({ ask: { phase: canListen ? 'listening' : 'idle', heard: '', result: null, error: '' } });
  if (canListen && !window.OnyxNative.listen()) setState({ ask: { phase: 'idle', heard: '', result: null, error: '' } });
}

export function listenAgain() {
  openAsk({ listen: true });
}

export const closeAsk = () => setState({ ask: null });

const say = (patch) => setState((s) => ({ ask: { ...(s.ask || {}), ...patch } }));

/** Run a request (from the voice recogniser, the phone or the on-screen keyboard). */
export async function runAsk(text) {
  const q = String(text || '').trim();
  if (!q) return say({ phase: 'idle', error: 'I didn’t catch that. Try again.' });
  say({ phase: 'thinking', heard: q, result: null, error: '' });
  let r;
  try {
    r = await api.invoke('ai:ask', { query: q, context: { now: localIso() } });
  } catch (e) {
    r = { intent: 'search', query: q, error: e.message };
  }
  return act(r, q);
}

/** Show a result Claude already gave (asked in the player overlay, handed over here). */
export function showAsk(result, q) {
  setState({ ask: { phase: 'thinking', heard: q || '', result: null, error: '' } });
  return act(result, q);
}

async function act(r, q) {
  const s = getState();
  const cat = s.catalog;
  switch (r.intent) {
    case 'channel': {
      const ch = findChannel(r.channel, cat?.live?.items);
      if (!ch) return say({ phase: 'result', result: { type: 'message', text: `I couldn’t find “${r.channel}” in your channels.` } });
      closeAsk();
      return openItem(ch, cat.live.items);
    }
    case 'continue':
    case 'open': {
      const it = findTitle(r.title, cat, { type: r.type, year: r.year }) || matchMixed(r.results || [], cat, { limit: 1 })[0];
      if (!it) return say({ phase: 'result', result: { type: 'message', text: `“${r.title}” isn’t in your playlist.` } });
      closeAsk();
      return r.intent === 'continue' ? watchNow(it) : openItem(it);
    }
    case 'titles': {
      const items = withinMinutes(matchMixed(r.results || [], cat, { limit: 30 }), r.maxMinutes).slice(0, 15);
      return say({
        phase: 'result',
        result: items.length ? { type: 'titles', say: r.say, items } : { type: 'message', text: 'None of those are in your playlist. Try asking another way.' },
      });
    }
    case 'guide': {
      const progs = await api
        .invoke('epg:search', { profileId: s.profileId, keywords: r.keywords, from: r.from || Date.now(), to: r.to || null, limit: 120 })
        .catch(() => []);
      const rows = guideRows(progs, cat?.live?.items);
      return say({
        phase: 'result',
        result: rows.length ? { type: 'guide', say: r.say, rows } : { type: 'message', text: 'Nothing like that in the TV guide for then.' },
      });
    }
    case 'player': {
      const m = await api.invoke('player:command', { type: 'voice', command: r.command, seconds: r.seconds, minutes: r.minutes }).catch(() => null);
      return say({ phase: 'result', result: { type: 'message', text: m?.message || 'Nothing is playing.' } });
    }
    case 'unknown':
      return say({ phase: 'result', result: { type: 'message', text: r.say } });
    default: {
      // A plain search (also when there's no AI key).
      closeAsk();
      const { searchFor } = await import('../views/Search.jsx');
      searchFor(r.query || q);
      return setState({ detail: null, section: 'search' });
    }
  }
}

/** Watch a guide row's channel now. */
export function watchRow(row) {
  const live = getState().catalog?.live?.items || [row.channel];
  closeAsk();
  const i = live.findIndex((c) => c.id === row.channel.id);
  return play(live, Math.max(0, i));
}
