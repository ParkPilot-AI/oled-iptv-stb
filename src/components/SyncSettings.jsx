// Settings → System → Sync across devices (electron/cloudsync.js): start a household
// code on one TV, join it on the others (typed on the phone, or with the remote).
import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useStore, toast } from '../lib/store.js';
import { syncNow } from '../lib/cloudsync.js';
import { Focusable } from './Focusable.jsx';
import { Modal } from './Modal.jsx';
import { PhoneQr, PHONE_EVENTS } from './PhoneQr.jsx';
import { TextField } from './VirtualKeyboard.jsx';

/** "just now", "5 minutes ago", "3 hours ago", "2 days ago". */
export function humanAgo(ts, now = Date.now()) {
  const m = Math.round((now - ts) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

function Row({ label, value, onSelect, danger }) {
  return (
    <Focusable className={`setting-row ${danger ? 'is-danger' : ''}`} onSelect={onSelect}>
      <span>{label}</span>
      {value && <span className="setting-value muted">{value}</span>}
    </Focusable>
  );
}

export function SyncSettings() {
  const pid = useStore((s) => s.profileId);
  const syncAt = useStore((s) => s.syncAt);
  const [st, setSt] = useState(null);
  const [modal, setModal] = useState(null); // 'code' | 'join'
  const [typed, setTyped] = useState('');
  const refresh = useCallback(
    () =>
      api
        .invoke('cloudsync:status', { profileId: pid })
        .then(setSt)
        .catch(() => {}),
    [pid]
  );
  useEffect(() => {
    refresh();
  }, [refresh, syncAt]);

  const start = async (code) => {
    try {
      const r = await api.invoke('cloudsync:start', { profileId: pid, code });
      await refresh();
      await syncNow();
      setModal(code ? null : 'code');
      toast(code ? 'Joined: this TV now syncs with your others' : 'Syncing started');
      return r;
    } catch (e) {
      toast(e.message || 'Couldn’t start syncing', 4000);
    }
  };
  useEffect(() => {
    if (modal !== 'join') return undefined;
    return api.on(PHONE_EVENTS.sync, (f) => f?.code && start(f.code));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modal]);

  if (!st) return null;
  return (
    <>
      <h2>Sync across devices</h2>
      {st.on ? (
        <>
          <Row label="Syncing" value={st.last ? `Last synced ${humanAgo(st.last)}` : 'Not synced yet'} onSelect={() => syncNow().then(refresh)} />
          {st.as && (
            <Row
              label="Syncing as"
              value={`${st.as.username || 'this playlist'} · ${st.as.viewer === 'main' ? 'main profile' : `${st.as.viewer}’s profile`}`}
            />
          )}
          <Row label="Add another TV" value="Show the code ›" onSelect={() => setModal('code')} />
          <Row
            label="Stop syncing on this TV"
            value="Keeps what’s here"
            danger
            onSelect={() =>
              api
                .invoke('cloudsync:stop')
                .then(refresh)
                .then(() => toast('This TV no longer syncs'))
            }
          />
        </>
      ) : (
        <>
          <Row label="Start syncing" value="Progress & favourites follow you ›" onSelect={() => start(null)} />
          <Row label="Join another TV" value="Enter its code ›" onSelect={() => setModal('join')} />
        </>
      )}
      {modal === 'code' && (
        <Modal onClose={() => setModal(null)} className="sync-modal" priority={150}>
          <h2>Your household sync code</h2>
          <p className="muted">On your other TV or laptop: Settings → System → Sync across devices → Join another TV, and enter:</p>
          <p className="sync-code">{st.code}</p>
          <p className="muted">Anyone with this code can see and change what you watch in ONYX, so keep it to your household.</p>
          <div className="row-buttons">
            <Focusable className="btn btn-primary" autoFocus onSelect={() => setModal(null)}>
              Done
            </Focusable>
          </div>
        </Modal>
      )}
      {modal === 'join' && (
        <Modal onClose={() => setModal(null)} className="sync-modal" priority={150}>
          <h2>Join another TV</h2>
          <div className="sync-join">
            <div>
              <TextField label="Sync code" value={typed} onChange={setTyped} placeholder="ABCDE-FGHJK-…" />
              <div className="row-buttons">
                <Focusable className="btn btn-primary" onSelect={() => start(typed)}>
                  Join
                </Focusable>
                <Focusable className="btn" onSelect={() => setModal(null)}>
                  Cancel
                </Focusable>
              </div>
            </div>
            <PhoneQr kind="sync" title="Or type it on your phone" text="Scan with your phone (same Wi-Fi) and type the code shown on your other TV." />
          </div>
        </Modal>
      )}
    </>
  );
}
