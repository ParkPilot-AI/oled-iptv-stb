// Settings → General → Button mapping: pick a function, press the remote button
// that should do it. Saved as the remote's own input code where ONYX can read it
// (works everywhere, also in the player), else as the key name the window gets.
//   settings.remoteLearned     { [input code]: key name }   → electron/remote.js
//   settings.remoteLearnedKeys { [window key]: key name }   → keys.js overrides
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { useKeyHandler, useBack } from '../nav/keys.js';
import { useStore, setState, toast } from '../lib/store.js';
import { Modal } from './Modal.jsx';
import { Focusable } from './Focusable.jsx';
import { FUNCTIONS, DEFAULT_KEYS, mappedTo, mappingPatch } from '../lib/buttonmap.js';

const CAPTURE_MS = 8000;

export function ButtonMapping({ onClose }) {
  const settings = useStore((s) => s.settings) || {};
  const learned = settings.remoteLearned || {};
  const learnedKeys = settings.remoteLearnedKeys || {};
  const [capturing, setCapturing] = useState(null); // [label, keyName] waiting for a press
  const [left, setLeft] = useState(0);
  const recent = useRef({ key: null, raw: null });
  const settle = useRef(null);
  const capRef = useRef(null);
  capRef.current = capturing;

  const save = async (press) => {
    const cap = capRef.current;
    if (!cap) return;
    setCapturing(null);
    const patch = mappingPatch(press, cap[1], learned, learnedKeys);
    if (!patch) {
      toast('ONYX can’t tell that button apart from others — try another, or restart the box and try again', 6000);
      return;
    }
    const s = await api.invoke('settings:update', patch);
    setState({ settings: s });
    toast(`${cap[0]}: ${press.code != null ? `code ${press.code}` : press.key}`);
  };

  // A press: the window's key event and/or the raw code from the remote, in either
  // order — collect both for a moment, then save (the raw code wins: it works in
  // every window).
  const decide = () => {
    clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      const { key, raw } = recent.current;
      recent.current = { key: null, raw: null };
      if (!capRef.current) return;
      if (raw) save({ code: raw.code, key: key?.key || null });
      else if (key) save({ code: null, key: key.key });
    }, 300);
  };

  // While capturing, every key is the answer (nothing navigates or closes).
  useKeyHandler(
    (action, e) => {
      if (!capRef.current) return false;
      if (e.repeat) return true;
      recent.current.key = { key: e.key };
      decide();
      return true;
    },
    { priority: 400 }
  );
  useBack(() => !!capRef.current, { priority: 400 });
  useEffect(() => {
    const off = api.on('remote:raw', ({ code } = {}) => {
      if (!capRef.current) return;
      recent.current.raw = { code };
      decide();
    });
    return () => {
      off();
      clearTimeout(settle.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Give up after a few seconds without a press.
  useEffect(() => {
    if (!capturing) return;
    setLeft(Math.round(CAPTURE_MS / 1000));
    const tick = setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    const stop = setTimeout(() => setCapturing(null), CAPTURE_MS);
    return () => {
      clearInterval(tick);
      clearTimeout(stop);
    };
  }, [capturing]);

  const resetAll = async () => {
    const s = await api.invoke('settings:update', { remoteLearned: {}, remoteLearnedKeys: { ...DEFAULT_KEYS } });
    setState({ settings: s });
    toast('Button mapping reset to the ONYX remote’s defaults');
  };

  return (
    <Modal onClose={() => !capRef.current && onClose()} className="button-mapping" priority={150}>
      <h2>Button mapping</h2>
      {capturing ? (
        <div className="mapping-capture">
          <p className="mapping-prompt">
            Press the button for <b>{capturing[0]}</b>
          </p>
          <p className="muted">Waiting… {left}s</p>
        </div>
      ) : (
        <>
          <p className="muted">Choose a function, then press the remote button that should do it. Buttons you don’t map keep working as they are.</p>
          <div className="mapping-list" data-focus-group="mapping">
            {FUNCTIONS.map(([label, keyName], i) => {
              const set = mappedTo(keyName, learned, learnedKeys);
              return (
                <Focusable
                  key={keyName}
                  className="mapping-row"
                  autoFocus={i === 0}
                  onSelect={() => {
                    recent.current = { key: null, raw: null };
                    setCapturing([label, keyName]);
                  }}
                >
                  <span className="mapping-fn">{label}</span>
                  <span className="mapping-btn">{set.length ? set.join(', ') : 'Remote’s own'}</span>
                </Focusable>
              );
            })}
          </div>
          <div className="row-buttons">
            <Focusable className="btn btn-primary" onSelect={onClose}>
              Done
            </Focusable>
            {Object.keys(learned).length + Object.keys(learnedKeys).length > 0 && (
              <Focusable className="btn" onSelect={resetAll}>
                Reset all
              </Focusable>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}
