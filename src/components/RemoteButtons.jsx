// Settings → General → Remote buttons: what each button on a TV remote does, a live
// test ("press any button"), and learning the logo button if it isn't recognised.
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useKeyHandler, keyAction } from '../nav/keys.js';
import { Modal } from './Modal.jsx';
import { Focusable } from './Focusable.jsx';
import { useStore, setState, toast } from '../lib/store.js';

export const LOGO_TARGETS = [
  ['search', 'Search'],
  ['live', 'Live TV'],
  ['favorites', 'Favourites'],
  ['settings', 'Settings'],
  ['sleep', 'Sleep (screen off)'],
];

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
  logo: 'Logo button',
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

export function RemoteButtons({ onClose }) {
  const settings = useStore((s) => s.settings) || {};
  const logoTo = LOGO_TARGETS.find(([k]) => k === (settings.remoteLogo || 'search'))?.[1] || 'Search';
  const [last, setLast] = useState(null); // { action, key, code }

  // Show every press; only keys that would leave this screen are held back.
  useKeyHandler(
    (action, e) => {
      const t = performance.now();
      // A code that arrived just before belongs to this press.
      setLast((l) => ({ action, key: e.key, code: l && l.action == null && t - (l.t || 0) < 300 ? l.code : null, t }));
      return !['up', 'down', 'left', 'right', 'enter', 'back'].includes(action);
    },
    { priority: 300 }
  );
  // Raw codes read from the remote (electron/remote.js), for buttons the window never sees.
  useEffect(
    () =>
      api.on('remote:raw', ({ code } = {}) => {
        setLast((l) =>
          l && l.code == null && performance.now() - (l.t || 0) < 300 ? { ...l, code } : { action: null, key: null, code, t: performance.now() }
        );
      }),
    []
  );

  const learn = async () => {
    if (!last) return;
    // The window got a named key nobody uses: remember the name. Otherwise the code.
    const patch =
      last.key && last.key !== 'Unidentified' && !keyAction({ key: last.key })
        ? { remoteLogoKey: last.key, remoteLogoCode: null }
        : last.code != null
          ? { remoteLogoCode: last.code, remoteLogoKey: null }
          : null;
    if (!patch) return toast('That button is already in use — press the logo button, then choose this again');
    const s = await api.invoke('settings:update', patch);
    setState({ settings: s });
    toast('Logo button learned');
  };

  const rows = [
    ['Home', 'Home screen (during a video: keeps playing in the corner)'],
    ['i', 'Info: stream details while watching; trailer preview on a poster'],
    ['▲ ▼ ◀ ▶ · OK', 'Move and select. While watching: seek or change channel; OK pauses'],
    ['Back', 'Back (hold OK on a poster for Favourites)'],
    ['≡', 'Side menu. While watching: audio and subtitles'],
    ['▷||', 'Play / pause. On a poster or channel: play it'],
    ['□', 'Stop'],
    ['Volume − / +', 'Volume'],
    ['Logo button', logoTo],
  ];
  const lastText = last
    ? last.action
      ? `${NAMES[last.action] || last.action}${last.key && last.key.length > 1 ? `  (${last.key})` : ''}`
      : `Unrecognised button${last.code != null ? ` (code ${last.code})` : ''}`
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
      <div className="row-buttons">
        <Focusable className="btn" onSelect={learn}>
          Use last button as the logo button
        </Focusable>
        <Focusable className="btn btn-primary" autoFocus onSelect={onClose}>
          Done
        </Focusable>
      </div>
    </Modal>
  );
}
