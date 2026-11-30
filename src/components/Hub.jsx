// Hub: a full-bleed "Spotlight" (top ~60%) above focus-locked rows. Used by Home
// and by the Discover tabs of Movies / TV Shows.
//  • With `slides` the spotlight is a carousel (trending titles): its button is
//    focusable, ◀ ▶ change slide, it advances by itself every few seconds.
//  • While a card in the rows has focus, the spotlight shows that card.
import { useEffect, useRef, useState } from 'react';
import { api, imgUrl } from '../lib/api.js';
import { useStore, resumeEntry, openItem, getState, toggleFavorite, isFavorite, watchNow, resumeFor } from '../lib/store.js';
import { episodeLabel } from '../lib/layout.js';
import { useNowNext } from '../lib/epg.js';
import { PosterCard, LandscapeCard, ChannelTile, Carousel, useRowLock, qualityTags } from './Cards.jsx';
import { Focusable } from './Focusable.jsx';
import { Icon } from './Icons.jsx';
import { useKeyHandler } from '../nav/keys.js';
import { useArt, useArtSettings, chooseArt } from '../lib/art.js';
import { rejectMatch } from '../lib/discover.js';
import { clock, pad, humanDuration, progressPct } from '../lib/format.js';

const SLIDE_MS = 8000;
const QUALITY_TAGS = new Set(['4K', 'HDR', 'FHD', 'HD']);
export const epBadge = (e) => `S${pad(e.season)} • E${pad(e.episode)}`;

const slideHero = (it) => ({ kind: it.kind, item: it, title: it.name, badge: it.badge });
// Muted trailer starts after the slide has been looked at this long (longer on
// low-power boxes, where looking up a trailer costs more).
const PREVIEW_DELAY = 2500;
const PREVIEW_DELAY_LITE = 4000;

function heroFor(row, it, epg) {
  if (row.type === 'cw') {
    const e = it.item;
    return {
      kind: e.kind,
      item: e,
      title: e.seriesName || e.name,
      subtitle: e.kind === 'episode' ? `${it.upNext ? 'Up next · ' : ''}${episodeLabel(e)}` : '',
      left: it.dur ? it.dur - it.pos : 0,
      pct: it.dur ? (it.pos / it.dur) * 100 : 0,
    };
  }
  if (row.type === 'live') return { kind: 'live', item: it, title: it.name, now: epg[it.epg]?.now, next: epg[it.epg]?.next };
  return { kind: it.kind, item: it, title: it.name };
}

/**
 * rows: [{ key, title, type: 'cw'|'live'|'poster'|'landscape', items }]
 * slides: provider items for the spotlight carousel (optional)
 * tabs: element drawn over the spotlight (pill tabs)
 */
export function Hub({ rows, slides, tabs, rowsKey, empty, className = '', preview = false }) {
  const [hero, setHero] = useState(null);
  const [slide, setSlide] = useState(0);
  const [onSpot, setOnSpot] = useState(false);
  const heroTimer = useRef(null);
  const ctaRef = useRef(null);
  const listRef = useRef(null);
  const [previewing, setPreviewing] = useState(false);
  const rowLock = useRowLock();
  const liveRow = rows.find((r) => r.type === 'live');
  const epg = useNowNext(liveRow ? liveRow.items : []);
  const visibleRows = rows.filter((r) => r.items.length);
  const hasSlides = !!slides?.length;
  const cur = hasSlides ? slides[slide % slides.length] : null;

  useEffect(() => () => clearTimeout(heroTimer.current), []);
  // Trending loads a moment after the page: if the user hasn't moved yet, start on the carousel.
  const hostRef = useRef(null);
  const moved = useRef(false);
  useEffect(() => {
    const onKey = () => (moved.current = true);
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  useEffect(() => {
    if (!hasSlides || !ctaRef.current || moved.current) return;
    const a = document.activeElement;
    if (!a || a === document.body || hostRef.current?.contains(a)) ctaRef.current.focus();
  }, [hasSlides]);
  useEffect(() => setSlide(0), [slides]);
  // Auto-advance while the carousel has focus (or nothing below has been chosen yet),
  // but not while its trailer preview is playing.
  useEffect(() => {
    if (!hasSlides || (!onSpot && hero) || previewing) return;
    const t = setInterval(() => setSlide((i) => (i + 1) % slides.length), SLIDE_MS);
    return () => clearInterval(t);
  }, [hasSlides, onSpot, hero, slides, slide, previewing]);

  // Spotlight buttons: [Resume / Watch now] [My List]. ◀ past the first button shows the
  // previous slide (or goes to the side menu on the first slide), ▶ past My List the next.
  // Info opens the title's page.
  useKeyHandler(
    (action) => {
      const a = document.activeElement;
      if (!hasSlides || (a !== ctaRef.current && a !== listRef.current)) return false;
      if (action === 'info') {
        if (cur) openItem(cur);
        return true;
      }
      if (a === ctaRef.current && action === 'left') {
        if (slide % slides.length === 0) return false; // let focus go to the side menu
        setSlide((i) => (i - 1 + slides.length) % slides.length);
        return true;
      }
      if (a === listRef.current && action === 'right') {
        setSlide((i) => (i + 1) % slides.length);
        return true;
      }
      return false;
    },
    { priority: 25 }
  );

  // Movies spotlight: after a moment on a film, its trailer plays muted beside the text.
  const tmdbOn = useStore((s) => !!s.settings?.tmdbKey && s.settings?.trailers !== false);
  const lowPower = useStore((s) => !!s.lowPower);
  useEffect(() => {
    if (!preview || !tmdbOn || !onSpot || cur?.kind !== 'movie') return;
    let cancelled = false;
    let started = false;
    const t = setTimeout(
      () => {
        if (getState().docked) return; // never interrupt the mini-player
        started = true;
        setPreviewing(true);
        api
          .invoke('trailer:play', {
            profileId: getState().profileId,
            item: { kind: cur.kind, id: cur.id, name: cur.name, year: cur.year, tmdbId: cur.tmdbId },
            title: cur.name,
            mode: 'hero',
            muted: true,
          })
          .then(() => cancelled && api.invoke('player:command', { type: 'stop' }))
          .catch(() => setPreviewing(false));
      },
      lowPower ? PREVIEW_DELAY_LITE : PREVIEW_DELAY
    );
    return () => {
      cancelled = true;
      clearTimeout(t);
      if (started) {
        setPreviewing(false);
        if (getState().heroPreview) api.invoke('player:command', { type: 'stop' }).catch(() => {});
      }
    };
  }, [preview, tmdbOn, onSpot, cur, lowPower]);
  const heroPreview = useStore((s) => s.heroPreview);
  useEffect(() => {
    if (!heroPreview) setPreviewing(false);
  }, [heroPreview]);
  const isFav = useStore((s) => (cur ? isFavorite(s.favorites, cur) : false));
  const progress = useStore((s) => s.progress);
  const canResume = !!(cur && resumeFor(progress, cur));

  const focusHero = (h) => {
    clearTimeout(heroTimer.current);
    heroTimer.current = setTimeout(() => setHero(h), 110);
  };

  const spotFocus = () => {
    clearTimeout(heroTimer.current);
    setOnSpot(true);
    setHero(null);
  };

  const first = visibleRows[0];
  const shownHero = cur && (onSpot || !hero) ? slideHero(cur) : hero || (first ? heroFor(first, first.items[0], epg) : null);

  const renderCard = (row, it, i) => {
    const h = () => {
      setOnSpot(false);
      focusHero(heroFor(row, it, epg));
    };
    const auto = !hasSlides && row === first && i === 0;
    if (row.type === 'cw') {
      const e = it.item;
      const left = it.dur > it.pos ? it.dur - it.pos : 0;
      return (
        <LandscapeCard
          key={it.key}
          item={e}
          title={e.seriesName || e.name}
          badge={e.kind === 'episode' ? `${it.upNext ? 'Next · ' : ''}${episodeLabel(e)}` : null}
          meta={it.upNext ? 'Up next' : left > 60 ? `${humanDuration(left)} left` : null}
          progress={it.dur ? (it.pos / it.dur) * 100 : 0}
          onFocus={h}
          onSelect={() => resumeEntry(it)}
          autoFocus={auto}
        />
      );
    }
    if (row.type === 'landscape') {
      return <LandscapeCard key={`${it.kind}${it.id}`} item={it} title={it.name} onFocus={h} onSelect={() => openItem(it)} autoFocus={auto} />;
    }
    if (row.type === 'live') {
      return <ChannelTile key={it.id} item={it} now={epg[it.epg]?.now} onFocus={h} onSelect={() => openItem(it, row.items)} autoFocus={auto} />;
    }
    if (row.type === 'top10') {
      return (
        <div key={`${it.kind}${it.id}`} className="top10-card">
          <span className="top10-num" aria-hidden="true">
            {i + 1}
          </span>
          <PosterCard item={it} onFocus={h} onSelect={() => openItem(it)} autoFocus={auto} />
        </div>
      );
    }
    return <PosterCard key={`${it.kind}${it.id}`} item={it} onFocus={h} onSelect={() => openItem(it)} autoFocus={auto} />;
  };

  return (
    <div ref={hostRef} className={`home2 ${hasSlides ? 'has-carousel' : ''} ${className}`}>
      <Spotlight hero={shownHero} carousel={hasSlides && (onSpot || !hero)} />
      {tabs}
      {hasSlides && (
        <div className="spot-carousel">
          <Focusable ref={ctaRef} className="btn btn-primary spot-cta" autoFocus onFocus={spotFocus} onSelect={() => cur && watchNow(cur)}>
            <Icon name="play" size="1.2rem" /> {canResume ? 'Resume' : 'Watch now'}
          </Focusable>
          <Focusable ref={listRef} className={`btn spot-list ${isFav ? 'is-on' : ''}`} onFocus={spotFocus} onSelect={() => cur && toggleFavorite(cur)}>
            <Icon name={isFav ? 'check' : 'plus'} size="1.2rem" /> My List
          </Focusable>
          <div className="spot-dots" aria-hidden="true">
            {slides.map((s, i) => (
              <i key={`${s.kind}${s.id}`} className={i === slide % slides.length ? 'is-on' : ''} />
            ))}
          </div>
        </div>
      )}
      <div className="home-rows">
        <div className="home-rows-inner" key={rowsKey} ref={rowLock.ref} onFocus={rowLock.onFocus} style={rowLock.style}>
          {visibleRows.length === 0 && empty}
          {visibleRows.map((row) => (
            <Carousel key={row.key} title={row.title} group={`hub-${rowsKey}-${row.key}`} count={row.items.length} className={`row-${row.type}`}>
              {row.items.map((it, i) => renderCard(row, it, i))}
            </Carousel>
          ))}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- spotlight
const infoCache = new Map();
function useDetails(hero) {
  const pid = useStore((s) => s.profileId);
  const it = hero?.item;
  const key = it && (it.kind === 'movie' || it.kind === 'series') ? `${it.kind}:${it.id}` : null;
  const [state, setState] = useState({ key: null, info: null });
  const setInfo = (info, k = key) => setState({ key: k, info });
  useEffect(() => {
    if (!key) return setInfo(null);
    if (infoCache.has(key)) return setInfo(infoCache.get(key));
    const t = setTimeout(() => {
      api
        .invoke(it.kind === 'movie' ? 'vod:info' : 'series:info', { profileId: pid, item: { id: it.id, name: it.name, icon: it.icon, ext: it.ext } })
        .then((r) => {
          const slim = {
            backdrop: r.backdrop,
            plot: r.plot,
            year: r.year,
            genre: r.genre,
            duration: r.duration,
            rating: r.rating,
            seasons: r.seasons?.length,
            tmdbId: r.tmdbId,
          };
          infoCache.set(key, slim);
          setInfo(slim, key);
        })
        .catch(() => infoCache.set(key, {}));
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, pid]);
  if (!key) return null;
  return state.key === key ? state.info : (infoCache.get(key) ?? null);
}

/** TMDB extras for the spotlight: age rating, runtime, release cadence (cached). */
const extraCache = new Map();
function useTmdbExtras(kind, tmdbId) {
  const on = useStore((s) => !!s.settings?.tmdbKey && s.settings?.artSource !== 'off');
  const key = on && tmdbId && (kind === 'movie' || kind === 'series') ? `${kind}:${tmdbId}` : null;
  const [v, setV] = useState(null);
  useEffect(() => {
    if (!key) return setV(null);
    if (extraCache.has(key)) return setV(extraCache.get(key));
    setV(null);
    let alive = true;
    const t = setTimeout(() => {
      api
        .invoke('discover:details', { kind: kind === 'series' ? 'tv' : 'movie', tmdbId })
        .then((r) => {
          extraCache.set(key, r || {});
          if (alive) setV(r || {});
        })
        .catch(() => extraCache.set(key, {}));
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return key ? v : null;
}

/** Crossfading backdrop: the new image fades in over the old once it has loaded. */
function Backdrop({ src, poster }) {
  const [layers, setLayers] = useState([]);
  useEffect(() => {
    setLayers((ls) => {
      const keep = ls
        .filter((l) => l.src !== src && l.ready)
        .slice(-1)
        .map((l) => ({ ...l, out: true }));
      return src ? [...keep, { src, ready: false, poster }] : keep;
    });
  }, [src, poster]);
  return (
    <div className="spot-backdrop">
      {layers.map((l) => (
        <img
          key={l.src}
          src={imgUrl(l.src, 1600)}
          alt=""
          decoding="async"
          className={`${l.ready && !l.out ? 'is-on' : ''} ${l.poster ? 'is-poster' : ''}`}
          onLoad={() => setLayers((ls) => ls.map((x) => (x.src === l.src ? { ...x, ready: true } : x)))}
          onError={() => setLayers((ls) => ls.filter((x) => x.src !== l.src))}
        />
      ))}
      <div className="spot-vignette" />
    </div>
  );
}

function Spotlight({ hero, carousel }) {
  const info = useDetails(hero);
  const mode = useArtSettings();
  const raw = hero?.item;
  // A discovery title matched by name may be a different film with the same name:
  // the provider's own TMDB id settles it. On a mismatch, show only the provider's data.
  const mismatch = !!(raw?.tmdb && info?.tmdbId && Number(info.tmdbId) !== Number(raw.tmdbId));
  useEffect(() => {
    if (mismatch) rejectMatch(raw);
  }, [mismatch, raw]);
  const it0 = raw && mismatch ? { ...raw, tmdb: undefined, tmdbId: info.tmdbId } : raw;
  const tid = info?.tmdbId || it0?.tmdbId;
  const art = useArt(it0 ? { ...it0, tmdbId: tid } : it0, !!hero && hero.kind !== 'live');
  const extras = useTmdbExtras(hero?.kind, tid);
  if (!hero) return <section className="spotlight" />;
  const it = it0;
  const live = hero.kind === 'live';
  const wide = chooseArt(mode, info?.backdrop || (hero.kind === 'episode' ? it.icon : ''), art?.backdrop || it.tmdb?.backdrop);
  const backdrop = live ? '' : wide || it.icon || it.seriesIcon || '';
  const isPoster = !live && !wide;
  const clearlogo = !live && art?.logo;
  const rating = info?.rating || it.rating || (it.tmdb?.rating ? it.tmdb.rating / 2 : 0);
  const pills = live
    ? [it.num ? `CH ${it.num}` : null, hero.now ? `${clock(hero.now.start)} – ${clock(hero.now.stop)}` : null, ...qualityTags(it.name)]
    : [
        info?.year || it.year,
        extras?.certification || null,
        rating ? `★ ${Number(rating).toFixed(1)}` : null,
        info?.duration ? humanDuration(info.duration) : extras?.runtime ? humanDuration(extras.runtime * 60) : null,
        info?.seasons ? `${info.seasons} season${info.seasons > 1 ? 's' : ''}` : hero.kind === 'series' ? 'Series' : null,
        ...qualityTags(it.name),
        info?.genre?.split(/[,/]/)[0]?.trim(),
        hero.left > 0 ? `${humanDuration(hero.left)} left` : null,
      ];
  const synopsis = live
    ? hero.now?.desc || (hero.next ? `Next: ${clock(hero.next.start)} ${hero.next.title}` : '')
    : info?.plot || it.plot || art?.overview || it.tmdb?.overview || '';

  return (
    <section className="spotlight">
      <Backdrop src={backdrop} poster={isPoster} />
      <div className="spot-text" key={`${hero.kind}:${it.id}`}>
        {!live && (hero.badge || extras?.badge) && (
          <div className="spot-badges">
            {[hero.badge, extras?.badge].filter(Boolean).map((b) => (
              <span key={b} className="spot-badge">
                {b}
              </span>
            ))}
          </div>
        )}
        {live && (
          <div className="spot-live">
            <span className="tag tag-live">LIVE</span>
            {it.icon && <img className="spot-logo" src={imgUrl(it.icon, 240)} alt="" />}
          </div>
        )}
        {clearlogo ? (
          <h1 className="spot-title spot-title-logo">
            <img src={imgUrl(clearlogo, 800)} alt={hero.title} />
          </h1>
        ) : (
          <h1 className="spot-title">{live && hero.now ? hero.now.title : hero.title}</h1>
        )}
        {(hero.subtitle || (live && hero.now)) && <div className="spot-sub">{hero.subtitle || it.name}</div>}
        <div className="spot-pills">
          {pills.filter(Boolean).map((p) => (
            <span key={p} className={`meta-pill ${QUALITY_TAGS.has(p) ? 'is-badge' : ''}`}>
              {p}
            </span>
          ))}
        </div>
        {live && hero.now && (
          <div className="progress spot-progress">
            <div style={{ width: `${progressPct(hero.now.start, hero.now.stop)}%` }} />
          </div>
        )}
        {hero.pct > 0 && (
          <div className="progress spot-progress">
            <div style={{ width: `${hero.pct}%` }} />
          </div>
        )}
        {synopsis && <p className="spot-synopsis">{synopsis}</p>}
      </div>
    </section>
  );
}
