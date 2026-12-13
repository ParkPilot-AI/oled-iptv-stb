// "Fix TV guide for this channel" (≡ on a channel → item menu): pick the guide
// channel that really is this channel. Likely matches first (from every guide
// source, with what's on now so you can tell), or search; "Automatic" undoes it.
import { useEffect, useState } from 'react';
import { Modal } from './Modal.jsx';
import { Focusable } from './Focusable.jsx';
import { TextField } from './VirtualKeyboard.jsx';
import { useStore, setState, getState, toast } from '../lib/store.js';
import { api } from '../lib/api.js';

export const openGuideFix = (item) => item && setState({ guideFix: item });

export function GuideFix() {
  const item = useStore((s) => s.guideFix);
  const pid = useStore((s) => s.profileId);
  const [query, setQuery] = useState('');
  const [list, setList] = useState(null);
  useEffect(() => setQuery(''), [item]);
  useEffect(() => {
    if (!item) return;
    let cancelled = false;
    setList(null);
    const t = setTimeout(() => {
      api
        .invoke('epg:candidates', { profileId: pid, name: item.name, query, limit: 10 })
        .then((r) => !cancelled && setList(r))
        .catch(() => !cancelled && setList([]));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [item, query, pid]);
  if (!item) return null;
  const close = () => setState({ guideFix: null });
  const choose = async (key) => {
    close();
    try {
      const r = await api.invoke('epg:fix', { profileId: getState().profileId, streamId: item.id, key });
      toast(key ? (r.applied ? 'Guide fixed' : 'Guide fixed — reloading the TV guide') : 'Back to automatic — reloading the TV guide');
    } catch (e) {
      toast(`Couldn't fix the guide: ${e.message}`);
    }
  };
  return (
    <Modal onClose={close} className="item-menu guide-fix" priority={170}>
      <h2 className="item-menu-title">TV guide for {item.name}</h2>
      <p className="muted">Pick the guide channel that matches. What's on now is shown to help.</p>
      <TextField label="Search guide channels" value={query} onChange={setQuery} placeholder={item.name} />
      <div className="item-menu-list guide-fix-list">
        {list === null && <p className="muted">Looking…</p>}
        {list?.length === 0 && <p className="muted">No guide channels found{query ? ` for “${query}”` : ''}.</p>}
        {list?.map((c, i) => (
          <Focusable
            key={c.id}
            className={`btn guide-fix-row ${c.id === String(item.epg || '').toLowerCase() ? 'is-current' : ''}`}
            autoFocus={i === 0}
            onSelect={() => choose(c.id)}
          >
            <span className="guide-fix-name">
              {c.name}
              {c.id === String(item.epg || '').toLowerCase() && <span className="tag tag-muted">Current</span>}
            </span>
            <span className="muted guide-fix-sub">
              {c.source}
              {c.now?.title ? ` · Now: ${c.now.title}` : ''}
            </span>
          </Focusable>
        ))}
        <Focusable className="btn" onSelect={() => choose(null)}>
          Automatic
        </Focusable>
      </div>
    </Modal>
  );
}
