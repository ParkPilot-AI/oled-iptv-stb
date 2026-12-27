// Cast & crew on title pages, a person's page (their work in your playlist), a
// film's collection, and "Catch me up" (AI recap). TMDB via electron/discover.js.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api, imgUrl } from '../lib/api.js';
import { useStore, getState, setState, openItem } from '../lib/store.js';
import { matchMixed } from '../lib/discover.js';
import { Focusable } from './Focusable.jsx';
import { PosterCard } from './Cards.jsx';
import { Monogram } from './Monogram.jsx';
import { Modal } from './Modal.jsx';
import { useBack } from '../nav/keys.js';
import { pushScope, focusFirst } from '../nav/spatial.js';

const tmdbOn = (s) => !!s.settings?.tmdbKey && s.settings?.artSource !== 'off';

/** Invoke once per argument signature; null while loading. */
function useInvoke(channel, arg, enabled = true) {
  const sig = enabled ? JSON.stringify(arg) : '';
  const [st, setSt] = useState({ sig: '', value: null });
  useEffect(() => {
    if (!sig) return;
    let alive = true;
    api
      .invoke(channel, arg)
      .catch(() => null)
      .then((v) => alive && setSt({ sig, value: v }));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel, sig]);
  return st.sig === sig ? st.value : null;
}

/** Open a person's page over the current title page (Back returns to it). */
export function openPerson(p) {
  const back = getState().detail;
  setState({ detail: { kind: 'person', person: p, back } });
}

/** "Cast & crew" row on a film or series page. kind: 'movie' | 'tv'. */
export function CastRow({ kind, tmdbId }) {
  const on = useStore(tmdbOn);
  const credits = useInvoke('discover:credits', { kind, tmdbId }, on && !!tmdbId);
  const people = useMemo(() => [...(credits?.crew || []).slice(0, 2), ...(credits?.cast || [])].slice(0, 14), [credits]);
  if (!people.length) return null;
  return (
    <section className="cast-row" data-focus-group="cast">
      <h3>Cast &amp; crew</h3>
      <div className="cast-scroll">
        {people.map((p) => (
          <Focusable key={`${p.id}:${p.role}`} className="cast-chip" onSelect={() => openPerson(p)}>
            <span className="cast-photo">
              <Photo src={p.photo} width={185} name={p.name} />
            </span>
            <span className="cast-name">{p.name}</span>
            <small className="cast-role">{p.role}</small>
          </Focusable>
        ))}
      </div>
    </section>
  );
}

/** A person's page: photo, short biography, and their films and series in this playlist. */
export function PersonPage({ person, back }) {
  const ref = useRef(null);
  const catalog = useStore((s) => s.catalog);
  const d = useInvoke('discover:person', { id: person.id });
  useLayoutEffect(() => pushScope(ref.current), []);
  useBack(() => (setState({ detail: back || null }), true), { priority: 95 });
  const mine = useMemo(
    () =>
      d?.credits?.length
        ? matchMixed(
            d.credits.map((c) => ({ ...c, reason: c.role })),
            catalog,
            { limit: 120 }
          )
        : [],
    [d, catalog]
  );
  useEffect(() => {
    if (d) requestAnimationFrame(() => focusFirst(ref.current));
  }, [d]);
  const missing = d?.credits ? d.credits.length - mine.length : 0;
  return (
    <div ref={ref} className="detail person-page">
      <div className="person-head">
        <span className="person-photo">
          <Photo src={d?.photo || person.photo} width={420} name={d?.name || person.name} />
        </span>
        <div>
          <h1>{d?.name || person.name}</h1>
          <div className="meta">{[d?.known, person.role].filter(Boolean).join('  ·  ')}</div>
          {d?.bio && <p className="plot clamp">{d.bio}</p>}
          {!d && <p className="muted">Loading…</p>}
        </div>
      </div>
      {d && (
        <>
          <h3 className="person-sub">{mine.length ? `In your playlist · ${mine.length}` : 'None of their films or series are in your playlist.'}</h3>
          <div className="person-grid" data-focus-group="person-titles">
            {mine.map((it, i) => (
              <PosterCard key={`${it.kind}:${it.id}`} item={it} subtitle={it.reason} caption autoFocus={i === 0} onSelect={() => openItem(it)} />
            ))}
          </div>
          {missing > 0 && mine.length > 0 && <p className="muted person-more">{missing} more of their titles aren’t in your playlist.</p>}
        </>
      )}
    </div>
  );
}

/** A film page's extras: its collection (needs the film's TMDB details first). */
export function MovieExtras({ tmdbId, currentId }) {
  const on = useStore(tmdbOn);
  const det = useInvoke('discover:details', { kind: 'movie', tmdbId }, on && !!tmdbId);
  return det?.collection ? <CollectionRow collection={det.collection} currentId={currentId} /> : null;
}

/** "The Godfather Collection" on a film's page: the parts in your playlist, watched ones ticked. */
export function CollectionRow({ collection, currentId }) {
  const catalog = useStore((s) => s.catalog);
  const progress = useStore((s) => s.progress);
  const c = useInvoke('discover:collection', { id: collection?.id }, !!collection?.id);
  const parts = useMemo(
    () =>
      c?.parts?.length
        ? matchMixed(
            c.parts.map((p) => ({ ...p, kind: 'movie' })),
            catalog,
            { limit: 20 }
          )
        : [],
    [c, catalog]
  );
  if (parts.length < 2) return null;
  return (
    <section className="collection-row" data-focus-group="collection">
      <h3>{c.name}</h3>
      <div className="cast-scroll">
        {parts.map((it) => {
          const watched = progress[`movie:${it.id}`]?.watched;
          return (
            <PosterCard
              key={it.id}
              item={it}
              caption
              subtitle={it.id === currentId ? 'This film' : watched ? '✓ Watched' : ''}
              onSelect={() => it.id !== currentId && openItem(it)}
            />
          );
        })}
      </div>
    </section>
  );
}

/** "Catch me up" / "What's it about?" button and its recap. */
export function CatchUpButton({ title, year, season, episode, kind = 'tv', className = 'btn', ...rest }) {
  const aiOn = useStore((s) => !!s.settings?.aiKey && s.settings?.ai !== false);
  const [open, setOpen] = useState(false);
  if (!aiOn || !title) return null;
  const label = kind === 'tv' && season && !(season === 1 && (episode || 1) === 1) ? 'Catch me up' : 'What’s it about?';
  return (
    <>
      <Focusable className={className} onSelect={() => setOpen(true)} {...rest}>
        {label}
      </Focusable>
      {open && <RecapModal title={title} year={year} season={season} episode={episode} kind={kind} label={label} onClose={() => setOpen(false)} />}
    </>
  );
}

export function RecapModal({ title, year, season, episode, kind, label, onClose }) {
  const r = useInvoke('ai:recap', { title, year, season, episode, kind });
  return (
    <Modal onClose={onClose} className="recap-modal">
      <h2>
        {label}
        <span className="muted"> · {title}</span>
      </h2>
      {kind === 'tv' && season ? (
        <p className="muted">
          Up to the start of S{season}E{episode || 1} · no spoilers beyond
        </p>
      ) : null}
      <p className="recap-text">{r ? r.text || 'Sorry, I don’t know this one well enough to recap it.' : 'Thinking…'}</p>
      <div className="row-buttons">
        <Focusable className="btn btn-primary" autoFocus onSelect={onClose}>
          Done
        </Focusable>
      </div>
    </Modal>
  );
}

/** A TMDB photo through the app's image cache (raw remote URLs don't load in the app); initials if none or it fails. */
function Photo({ src, width, name }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  const url = imgUrl(src, width);
  if (!url || failed) return <Monogram name={name} />;
  return <img src={url} alt="" decoding="async" draggable={false} onError={() => setFailed(true)} />;
}
