// Settings → General → Remote buttons: what each button on a TV remote does, a live
// test ("press any button"), and teaching ONYX a button it doesn't recognise
// (volume buttons on some remotes send their own codes).
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { useKeyHandler } from '../nav/keys.js';
import { useStore, setState, toast } from '../lib/store.js';
import { Modal } from './Modal.jsx';
import { Focusable } from './Focusable.jsx';
import { DEFAULT_KEYS } from '../lib/buttonmap.js';

const NAMES = {
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  enter: 'OK',
  back: 'Back',
  home: 'Home',
  info: 'i (Info)',
  menu: '≡ (Menu)',
  playPause: 'Play / Pause',
  stop: 'Stop',
  volUp: 'Volume +',
  volDown: 'Volume −',
  mute: 'Mute',
  guide: 'Guide',
  fav: 'Favourite',
  audio: 'Audio',
  subs: 'Subtitles',
  chUp: 'Channel +',
  chDown: 'Channel −',
  next: 'Next',
  prev: 'Previous',
  sleep: 'Power',
};

/** What an unrecognised button can be taught to do: [action, label, key name]. */
const TEACH = [
  ['volUp', 'Volume +', 'AudioVolumeUp'],
  ['volDown', 'Volume −', 'AudioVolumeDown'],
  ['mute', 'Mute', 'AudioVolumeMute'],
  ['menu', '≡ Menu', 'ContextMenu'],
  ['info', 'Info', 'Info'],
];

/** A window key name worth remembering (not one every unknown button shares). */
const usableKey = (k) => !!k && k !== 'Unidentified' && k !== 'Dead' && k !== 'Process';

export function RemoteButtons({ onClose }) {
  const settings = useStore((s) => s.settings) || {};
  // The last press nobody recognised: kept while the remote moves to the teach buttons.
  const [pending, setPending] = useState(null); // { key, code, device }
  const [last, setLast] = useState(null); // { action, key, code }

  // Show every press; only keys that would leave this screen are held back.
  // A press is "to teach" only if nothing recognised it: the window's key event and
  // the raw code from the remote can arrive in either order, so wait a moment.
  const recent = useRef({ key: null, raw: null }); // last window press / raw code, with times
  const settle = useRef(null);
  const decide = () => {
    clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      const { key, raw } = recent.current;
      const now = performance.now();
      const k = key && now - key.t < 600 ? key : null;
      const r = raw && now - raw.t < 600 ? raw : null;
      if (k?.action) return; // recognised: nothing to teach
      if (r) setPending({ code: r.code, device: r.device, key: k?.key || null });
      else if (k && usableKey(k.key)) setPending({ code: null, key: k.key });
    }, 350);
  };
  useKeyHandler(
    (action, e) => {
      const t = performance.now();
      setLast((l) => ({ action, key: e.key, code: l && l.action == null && t - (l.t || 0) < 300 ? l.code : null, t }));
      recent.current.key = { action, key: e.key, t };
      decide();
      return !['up', 'down', 'left', 'right', 'enter', 'back'].includes(action);
    },
    { priority: 300 }
  );
  // Raw codes read from the remote (electron/remote.js), for buttons the window never sees.
  useEffect(() => {
    const off = api.on('remote:raw', ({ code, device } = {}) => {
      const t = performance.now();
      setLast((l) => (l && l.code == null && t - (l.t || 0) < 300 ? { ...l, code } : { action: null, key: null, code, t }));
      recent.current.raw = { code, device, t };
      decide();
    });
    return () => {
      off();
      clearTimeout(settle.current);
    };
     
  }, []);

  const rows = [
    ['Home', 'Home screen (during a video: keeps playing in the corner)'],
    ['i', 'Info: stream details while watching; trailer preview on a poster'],
    ['▲ ▼ ◀ ▶ · OK', 'Move and select. While watching: seek or change channel; OK pauses'],
    ['Back', 'Back (hold OK on a poster for Favourites)'],
    ['≡', 'On a poster or channel: play, favourite, details. While watching: favourite, audio, subtitles. Elsewhere: side menu'],
    ['▷||', 'Play / pause. On a poster or channel: play it'],
    ['□', 'Stop'],
    ['Volume − / +', 'Volume'],
  ];
  const teachable = !!pending;

  const teach = async (keyName, label) => {
    if (!pending) return;
    const patch = {};
    if (pending.code != null) patch.remoteLearned = { ...(settings.remoteLearned || {}), [pending.code]: keyName };
    else patch.remoteLearnedKeys = { ...(settings.remoteLearnedKeys || {}), [pending.key]: keyName };
    const s = await api.invoke('settings:update', patch);
    setState({ settings: s });
    setPending(null);
    toast(`Button set to ${label}`);
  };
  const forget = async () => {
    const s = await api.invoke('settings:update', { remoteLearned: {}, remoteLearnedKeys: { ...DEFAULT_KEYS } });
    setState({ settings: s });
    toast('Taught buttons cleared: back to the default mapping');
  };
  const taughtCount = Object.keys(settings.remoteLearned || {}).length + Object.keys(settings.remoteLearnedKeys || {}).length;

  const lastText = last
    ? last.action
      ? `${NAMES[last.action] || last.action}${last.key && last.key.length > 1 ? `  (${last.key})` : ''}`
      : `Unrecognised button${last.code != null ? ` (code ${last.code})` : ''}${usableKey(last.key) ? ` · ${last.key}` : ''}`
    : 'Press any button on your remote…';

  return (
    <Modal onClose={onClose} className="remote-buttons" priority={150}>
      <h2>Remote buttons</h2>
      <table className="remote-table">
        <tbody>
          {rows.map(([b, what]) => (
            <tr key={b}>
              <th>{b}</th>
              <td>{what}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="remote-last">
        <span className="muted">Last button:</span> <b>{lastText}</b>
      </div>
      {teachable ? (
        <>
          <p className="muted">
            Make the unrecognised button{pending.code != null ? ` (code ${pending.code}${pending.device ? `, ${pending.device}` : ''})` : ` (${pending.key})`} do:
          </p>
          <div className="row-buttons">
            {TEACH.map(([a, label, keyName]) => (
              <Focusable key={a} className="btn" onSelect={() => teach(keyName, label)}>
                {label}
              </Focusable>
            ))}
          </div>
        </>
      ) : (
        last &&
        !last.action &&
        last.code == null &&
        !usableKey(last.key) && (
          <p className="muted">
            ONYX gets this button but can’t tell it apart from other unknown buttons. Restart the box and try again — or it may only work as an infrared TV button.
          </p>
        )
      )}
      <div className="row-buttons">
        <Focusable className="btn btn-primary" autoFocus onSelect={onClose}>
          Done
        </Focusable>
        {taughtCount > 0 && (
          <Focusable className="btn" onSelect={forget}>
            Forget taught buttons ({taughtCount})
          </Focusable>
        )}
      </div>
    </Modal>
  );
}
