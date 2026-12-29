import { useEffect, useState, useDeferredValue, useMemo } from 'react';
import { useStore, openItem, getState, setState } from '../lib/store.js';
import { api } from '../lib/api.js';
import { searchCatalog } from '../lib/search.js';
import { useNowNext } from '../lib/epg.js';
import { useDiscover, useAiSuggestions } from '../lib/discover.js';
import { CHIPS, sportsChannels, uhdMovies, recentlyAdded, addRecent } from '../lib/searchChips.js';
import { VirtualKeyboard } from '../components/VirtualKeyboard.jsx';
import { PosterCard, ChannelCard, Carousel } from '../components/Cards.jsx';
import { Focusable } from '../components/Focusable.jsx';
import { Modal } from '../components/Modal.jsx';
import { PhoneQr } from '../components/PhoneQr.jsx';
import { Icon } from '../components/Icons.jsx';
import { AskResults } from '../components/AskOnyx.jsx';
import { runAsk, listenAgain, voiceAvailable, closeAsk } from '../lib/ask.js';

const memory = { q: '', chip: null };

/** Start the next search with this text (another app asked ONYX to search for a title). */
export function presetSearch(q) {
  memory.q = String(q || '');
  memory.chip = null;
}

/** Recent searches for this playlist and household profile. */
function useRecentSearches() {
  const profileId = useStore((s) => s.profileId);
  const viewer = useStore((s) => s.viewer?.id);
  const [recent, setRecent] = useState([]);
  useEffect(() => {
    api
      .invoke('doc:get', { profileId, name: 'searches' })
      .then((d) => setRecent(d?.recent || []))
      .catch(() => {});
  }, [profileId, viewer]);
  const remember = (term) => {
    const next = addRecent(recent, term);
    if (next === recent || next[0] === recent[0]) return;
    setRecent(next);
    api.invoke('doc:set', { profileId: getState().profileId, name: 'searches', data: { recent: next } }).catch(() => {});
  };
  return [recent, remember];
}

export function Search() {
  const catalog = useStore((s) => s.catalog);
  const detailOpen = useStore((s) => !!s.detail);
  const [q, setQ] = useState(memory.q);
  const [chip, setChip] = useState(memory.chip);
  const dq = useDeferredValue(q);
  const res = useMemo(() => (dq.trim() ? searchCatalog(catalog, dq) : null), [catalog, dq]);
  const epg = useNowNext(res?.live.slice(0, 20) || []);
  // Claude: what they probably mean (typos, half a title, the plot, an actor).
  const suggested = useAiSuggestions(dq);
  const [recent, remember] = useRecentSearches();
  // Ask ONYX lives here: the keyboard's last key asks, the mic listens, the phone types.
  const aiOn = useStore((s) => !!s.settings?.aiKey && s.settings?.ai !== false);
  const ask = useStore((s) => s.ask);
  const searchSet = useStore((s) => s.searchSet);
  const voice = voiceAvailable();
  const [phone, setPhone] = useState(false);
  // Words from voice / the phone / a hand-off go into the box (and are searched too).
  useEffect(() => {
    if (searchSet) setQ(searchSet.q);
  }, [searchSet]);
  // Typing something new clears an answer to the previous question.
  useEffect(() => {
    if (ask && ask.phase !== 'listening' && ask.heard && q.trim() !== ask.heard) closeAsk();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  useEffect(() => {
    memory.q = q;
    memory.chip = chip;
  }, [q, chip]);
  // Search starts empty each time it's opened: leaving it clears the box, the
  // filter and any answer (recent searches keep what you looked for).
  useEffect(
    () => () => {
      memory.q = '';
      memory.chip = null;
      setState({ searchSet: null, ask: null });
    },
    []
  );
  // Coming back to ONYX after a while away (15 minutes or more) also starts afresh.
  useEffect(() => {
    let hiddenAt = 0;
    const onVis = () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt >= 15 * 60e3) {
        setQ('');
        setChip(null);
        setState({ searchSet: null, ask: null });
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);
  useEffect(() => {
    if (q.trim()) setChip(null);
  }, [q]);

  // Opening something from the results remembers the search.
  const open = (item, list) => {
    if (dq.trim()) remember(dq.trim());
    openItem(item, list);
  };

  const total = res ? res.live.length + res.movies.length + res.series.length : 0;
  return (
    <div className="search">
      <div className="search-left">
        <div className="search-head">
          <h1>Search</h1>
          {aiOn && (
            <Focusable className="search-mic" onSelect={() => (voice ? listenAgain() : setPhone(true))} aria-label={voice ? 'Speak' : 'Ask from your phone'}>
              <Icon name="mic" size="1.3rem" />
              <span>{voice ? 'Speak' : 'Phone'}</span>
            </Focusable>
          )}
        </div>
        <VirtualKeyboard
          value={q}
          onChange={setQ}
          placeholder={aiOn ? 'Search, or ask anything…' : 'Type to search…'}
          group="search-kb"
          active={!detailOpen}
          {...(aiOn ? { doneLabel: 'Ask', onDone: () => q.trim() && runAsk(q) } : {})}
        />
        {aiOn && <p className="search-hint muted">Ask: “a funny film under 90 minutes”, “what football’s on tonight?”</p>}
      </div>
      <div className="search-results">
        <AskResults />
        {!res && !ask && (
          <>
            <div className="search-chips" data-focus-group="s-chips">
              {CHIPS.map((c) => (
                <Focusable key={c.id} className={`pill ${chip === c.id ? 'is-active' : ''}`} onSelect={() => setChip(chip === c.id ? null : c.id)}>
                  {c.label}
                </Focusable>
              ))}
            </div>
            {recent.length > 0 && (
              <div className="search-recent" data-focus-group="s-recent">
                <span className="muted">Recent</span>
                {recent.map((t) => (
                  <Focusable key={t} className="pill pill-recent" onSelect={() => setQ(t)}>
                    {t}
                  </Focusable>
                ))}
              </div>
            )}
            {chip ? <ChipResults id={chip} catalog={catalog} /> : <p className="empty big">Channels, movies and series appear here as you type.</p>}
          </>
        )}
        {res && !total && !suggested.length && !ask && (
          <p className="empty big">
            No results for “{dq}”{aiOn ? ' · press Ask to ask ONYX instead' : ''}
          </p>
        )}
        {res && (
          <>
            {suggested.length > 0 && (
              <Carousel title="Suggested" group="s-ai" count={suggested.length}>
                {suggested.map((m) => (
                  <PosterCard key={`${m.kind}:${m.id}`} item={m} caption subtitle={m.year} onSelect={() => open(m)} />
                ))}
              </Carousel>
            )}
            <Carousel title={`Channels · ${res.live.length}`} group="s-live" count={res.live.length}>
              {res.live.map((c) => (
                <ChannelCard key={c.id} item={c} nowTitle={epg[c.epg]?.now?.title} onSelect={() => open(c, res.live)} />
              ))}
            </Carousel>
            <Carousel title={`Movies · ${res.movies.length}`} group="s-movies" count={res.movies.length}>
              {res.movies.map((m) => (
                <PosterCard key={m.id} item={m} caption subtitle={m.year} onSelect={() => open(m)} />
              ))}
            </Carousel>
            <Carousel title={`Series · ${res.series.length}`} group="s-series" count={res.series.length}>
              {res.series.map((m) => (
                <PosterCard key={m.id} item={m} caption subtitle={m.year} onSelect={() => open(m)} />
              ))}
            </Carousel>
          </>
        )}
      </div>
      {phone && (
        <Modal onClose={() => setPhone(false)} className="phone-keys" priority={150}>
          <h2>Ask ONYX from your phone</h2>
          <PhoneQr
            kind="ask"
            title="Scan with your phone"
            text="Same Wi-Fi as this TV. Type, or tap the microphone on your phone’s keyboard and speak. Ask as often as you like."
          />
          <div className="row-buttons">
            <Focusable className="btn btn-primary" onSelect={() => setPhone(false)}>
              Close
            </Focusable>
          </div>
        </Modal>
      )}
    </div>
  );
}

const TRENDING = ['trending'];

/** What a quick-filter chip shows. */
function ChipResults({ id, catalog }) {
  const films = useDiscover('movie', id === 'trending' ? TRENDING : []);
  const shows = useDiscover('tv', id === 'trending' ? TRENDING : []);
  const live = useMemo(() => (id === 'sports' ? sportsChannels(catalog.live) : []), [id, catalog]);
  const epg = useNowNext(live.slice(0, 20));
  const rows = useMemo(() => {
    if (id === 'trending')
      return [
        ['Trending films', films.trending || []],
        ['Trending TV', shows.trending || []],
      ];
    if (id === '4k') return [['4K movies', uhdMovies(catalog.vod)]];
    if (id === 'recent') return [['Recently added', recentlyAdded(catalog.vod, catalog.series)]];
    return [];
  }, [id, catalog, films, shows]);
  if (id === 'sports') {
    if (!live.length) return <p className="empty big">No sports channels found in this playlist.</p>;
    return (
      <Carousel title={`Live sports · ${live.length}`} group="s-chip-live" count={live.length}>
        {live.map((c) => (
          <ChannelCard key={c.id} item={c} nowTitle={epg[c.epg]?.now?.title} onSelect={() => openItem(c, live)} />
        ))}
      </Carousel>
    );
  }
  const any = rows.some(([, list]) => list.length);
  if (!any) return <p className="empty big">{id === 'trending' ? 'Trending needs a TMDB key (Settings → Library).' : 'Nothing here in this playlist.'}</p>;
  return rows.map(([title, list], i) =>
    list.length ? (
      <Carousel key={title} title={`${title} · ${list.length}`} group={`s-chip-${i}`} count={list.length}>
        {list.map((m) => (
          <PosterCard key={`${m.kind}:${m.id}`} item={m} caption subtitle={m.year} onSelect={() => openItem(m)} />
        ))}
      </Carousel>
    ) : null
  );
}
