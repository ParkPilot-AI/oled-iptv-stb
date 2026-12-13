// Ask ONYX inside Search (src/lib/ask.js): what was heard, a thinking bar, then the
// answer — picks, what's on, or a short reply — above the ordinary search results.
import { useEffect } from 'react';
import { Focusable } from './Focusable.jsx';
import { PosterCard, Carousel } from './Cards.jsx';
import { ChannelLogo } from './Monogram.jsx';
import { Icon } from './Icons.jsx';
import { api } from '../lib/api.js';
import { useStore, openItem, getState, setState } from '../lib/store.js';
import { toggleReminder, isReminded } from '../lib/reminders.js';
import { closeAsk, runAsk, watchRow, openAsk, showAsk } from '../lib/ask.js';
import { clock } from '../lib/format.js';

/** Events that start or answer Ask ONYX from anywhere (mounted once in App). */
export function AskEvents() {
  useEffect(() => {
    const offs = [
      // Android's recogniser answered (MainActivity.onActivityResult).
      api.on('voice:result', (r) => {
        if (r?.cancelled || !r?.text) return getState().ask?.phase === 'listening' && setState({ ask: null });
        runAsk(r.text);
      }),
      // Typed or dictated on the phone (phonelogin.js "ask").
      api.on('phonelink:ask', (f) => {
        openAsk({ listen: false });
        runAsk(f?.q);
      }),
      // Asked during playback for something the player can't do itself (OsdApp).
      api.on('ask:show', (p) => (p?.result ? showAsk(p.result, p.query) : (openAsk({ listen: false }), runAsk(p?.query)))),
    ];
    return () => offs.forEach((off) => off());
  }, []);
  return null;
}

/** The Ask ONYX block at the top of the Search results (nothing when idle). */
export function AskResults() {
  const ask = useStore((s) => s.ask);
  const reminders = useStore((s) => s.reminders);
  if (!ask) return null;
  const r = ask.result;
  return (
    <section className="ask-block" aria-live="polite">
      <div className="ask-line">
        <span className={`ask-mic ${ask.phase === 'listening' ? 'is-live' : ''}`}>
          <Icon name="mic" size="1.2rem" />
        </span>
        <span className="ask-heard">
          {ask.phase === 'listening' ? 'Listening… speak now' : <>Ask ONYX · “{ask.heard}”</>}
          {r?.say && <span className="muted"> · {r.say}</span>}
        </span>
        <Focusable className="ask-close" onSelect={closeAsk} aria-label="Clear">
          ✕
        </Focusable>
      </div>
      {ask.phase === 'thinking' && <div className="ask-thinking" aria-label="Thinking" />}
      {r?.type === 'message' && <p className="ask-say">{r.text}</p>}
      {r?.type === 'titles' && (
        <Carousel title={`Picks · ${r.items.length}`} group="s-ask" count={r.items.length}>
          {r.items.map((it) => (
            <PosterCard key={`${it.kind}:${it.id}`} item={it} subtitle={it.reason} caption onSelect={() => openItem(it)} />
          ))}
        </Carousel>
      )}
      {r?.type === 'guide' && (
        <div className="ask-guide" data-focus-group="s-ask-guide">
          {r.rows.map((p) => {
            const live = p.start <= Date.now() && p.stop > Date.now();
            const set = !live && isReminded(reminders, p.channel.epg, p.start);
            return (
              // On now: watch it. Later: remind me (OK again to forget).
              <Focusable key={`${p.epgId}:${p.start}`} className="ask-prog" onSelect={() => (live ? watchRow(p) : toggleReminder(p, p.channel))}>
                <span className="ask-prog-logo">
                  <ChannelLogo ch={p.channel} size={160} />
                </span>
                <span className="ask-prog-when">
                  {live ? <b className="ask-now">ON NOW</b> : `${clock(p.start)}–${clock(p.stop)}`}
                  {!live && <small className="ask-remind">{set ? '⏰ Reminder set' : 'OK: remind me'}</small>}
                </span>
                <span className="ask-prog-title">
                  {p.title}
                  <small>{p.channel.name}</small>
                </span>
              </Focusable>
            );
          })}
        </div>
      )}
    </section>
  );
}
