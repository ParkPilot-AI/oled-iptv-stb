// Ask ONYX panel (src/lib/ask.js): listening → thinking → what was found.
import { useEffect, useState } from 'react';
import { Modal } from './Modal.jsx';
import { Focusable } from './Focusable.jsx';
import { PosterCard } from './Cards.jsx';
import { ChannelLogo } from './Monogram.jsx';
import { VirtualKeyboard } from './VirtualKeyboard.jsx';
import { PhoneQr } from './PhoneQr.jsx';
import { Icon } from './Icons.jsx';
import { api } from '../lib/api.js';
import { useStore, openItem } from '../lib/store.js';
import { toggleReminder, isReminded } from '../lib/reminders.js';
import { closeAsk, listenAgain, runAsk, voiceAvailable, watchRow, openAsk, showAsk } from '../lib/ask.js';
import { clock } from '../lib/format.js';

/** Events that start or answer Ask ONYX from anywhere (mounted once in App). */
export function AskEvents() {
  useEffect(() => {
    const offs = [
      // Android's recogniser answered (MainActivity.onActivityResult).
      api.on('voice:result', (r) => {
        if (r?.cancelled || !r?.text) return closeAskIfListening();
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

function closeAskIfListening() {
  // Cancelled the recogniser: keep the panel, ready to type or try again.
  import('../lib/store.js').then(({ getState, setState }) => {
    const a = getState().ask;
    if (a?.phase === 'listening') setState({ ask: { ...a, phase: 'idle' } });
  });
}

export function AskOnyx() {
  const ask = useStore((s) => s.ask);
  const reminders = useStore((s) => s.reminders);
  const [typed, setTyped] = useState('');
  useEffect(() => {
    if (!ask) setTyped('');
  }, [ask]);
  if (!ask) return null;
  const voice = voiceAvailable();
  const r = ask.result;
  return (
    <Modal onClose={closeAsk} className="ask-onyx" priority={150}>
      <header className="ask-head">
        <span className={`ask-mic ${ask.phase === 'listening' ? 'is-live' : ''}`}>
          <Icon name="mic" size="1.6rem" />
        </span>
        <div>
          <h2>Ask ONYX</h2>
          <p className="muted">
            {ask.phase === 'listening'
              ? 'Listening… speak now'
              : ask.phase === 'thinking'
                ? `“${ask.heard}”`
                : ask.heard
                  ? `You asked: “${ask.heard}”`
                  : 'Say or type what you’d like: “put on BBC One”, “a funny film under 90 minutes”, “what football’s on tonight?”'}
          </p>
        </div>
      </header>

      {ask.phase === 'thinking' && <div className="ask-thinking" aria-label="Thinking" />}
      {ask.error && <p className="ask-error">{ask.error}</p>}

      {r?.type === 'message' && <p className="ask-say">{r.text}</p>}

      {r?.type === 'titles' && (
        <>
          {r.say && <h3 className="ask-sub">{r.say}</h3>}
          <div className="ask-grid">
            {r.items.map((it, i) => (
              <PosterCard key={`${it.kind}:${it.id}`} item={it} subtitle={it.reason} caption autoFocus={i === 0} onSelect={() => (closeAsk(), openItem(it))} />
            ))}
          </div>
        </>
      )}

      {r?.type === 'guide' && (
        <>
          {r.say && <h3 className="ask-sub">{r.say}</h3>}
          <div className="ask-guide">
            {r.rows.map((p, i) => {
              const live = p.start <= Date.now() && p.stop > Date.now();
              const set = !live && isReminded(reminders, p.channel.epg, p.start);
              return (
                <Focusable
                  key={`${p.epgId}:${p.start}`}
                  className="ask-prog"
                  autoFocus={i === 0}
                  // On now: watch it. Later: remind me (OK again to forget).
                  onSelect={() => (live ? watchRow(p) : toggleReminder(p, p.channel))}
                >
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
        </>
      )}

      {(ask.phase === 'idle' || ask.phase === 'result') && (
        <div className="ask-input">
          <div className="ask-actions">
            {voice && (
              <Focusable className="btn btn-primary" onSelect={listenAgain} autoFocus={!r}>
                <Icon name="mic" /> {r ? 'Ask again' : 'Speak'}
              </Focusable>
            )}
            <Focusable className="btn" onSelect={closeAsk}>
              Close
            </Focusable>
          </div>
          <div className={`ask-row ${voice ? '' : 'has-phone'}`}>
            <div className="ask-type">
              <VirtualKeyboard
                value={typed}
                onChange={setTyped}
                onDone={() => typed.trim() && runAsk(typed)}
                doneLabel="Ask"
                placeholder="Type a request…"
                group="ask-kb"
              />
            </div>
            {!voice && (
              <div className="ask-phone">
                <PhoneQr
                  kind="ask"
                  title="Or speak on your phone"
                  text="Scan with your phone (same Wi-Fi), then tap the microphone on its keyboard and speak. Ask as often as you like."
                />
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
