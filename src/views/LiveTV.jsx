// Live TV: timeline grid guide.
//   ┌ hero: selected programme (title, time, progress, synopsis) ────────────┐
//   ├ category chips ─────────────────────────────────────────────────────────┤
//   ├ timeline 19:00 · 19:30 · 20:00 · 20:30            │ now line           │
//   ├ 101 BBC One   │ News ▓▓▓▓│ The Show          │ Film …                   │
//   └ 102 …                                                                  ┘
// Navigation uses a time cursor (like a set-top box): ◀▶ step programme by
// programme and scroll the time window; ▲▼ change channel at the same time.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore, openItem, isFavorite, getState, toast } from '../lib/store.js';
import { useSchedules, SLOT, floorSlot } from '../lib/epg.js';
import { Focusable } from '../components/Focusable.jsx';
import { LazyImg } from '../components/Cards.jsx';
import { Monogram } from '../components/Monogram.jsx';
import { Icon } from '../components/Icons.jsx';
import { useKeyHandler, useBack } from '../nav/keys.js';
import { focusEl, focusGroup } from '../nav/spatial.js';
import { clock, progressPct, humanDuration } from '../lib/format.js';
import { localeCountry, orderCats } from '../lib/region.js';
import { warmLogos } from '../lib/logowarm.js';
import { toggleReminder, isReminded } from '../lib/reminders.js';
import { api } from '../lib/api.js';

const WINDOW = 2 * 3600e3; // visible time span
const MAX_AHEAD = 34 * 3600e3; // how far right the window may scroll
const ROW_REM = 5.4;

// cat: null until you pick one — then Favourites (if you have any) opens first.
const memory = { cat: null, row: 0 };
// In the order Sky lists them (Entertainment 1xx, Movies 3xx, Sports 4xx, News 5xx, Kids 6xx).
const GENRES = [
  ['entertainment', 'Entertainment'],
  ['movies', 'Movies'],
  ['sports', 'Sports'],
  ['news', 'News'],
  ['documentaries', 'Documentaries'],
  ['kids', 'Kids'],
  ['music', 'Music'],
  ['international', 'International'],
  ['adult', 'Adult'],
];

const dayLabel = (t) => {
  const d = new Date(t);
  if (d.toDateString() === new Date().toDateString()) return 'Today';
  if (d.toDateString() === new Date(Date.now() + 864e5).toDateString()) return 'Tomorrow';
  return d.toLocaleDateString(undefined, { weekday: 'short' });
};

export function LiveTV() {
  const live = useStore((s) => s.catalog.live);
  const savedFavs = useStore((s) => s.favorites.live);
  // Favourites as they are in the playlist now (current number, logo and guide).
  const favs = useMemo(() => {
    const byId = new Map(live.items.map((c) => [c.id, c]));
    return savedFavs.map((f) => byId.get(f.id) || f).sort((a, b) => (a.num || 1e9) - (b.num || 1e9));
  }, [savedFavs, live]);
  const [catId, setCatId] = useState(() => memory.cat ?? (favs.length ? '__fav' : '__all'));
  const homeCountry = useMemo(() => localeCountry(), []);
  // Favourites' logos ahead of time (they're what you open first).
  useEffect(() => warmLogos(favs), [favs]);
  // Channels grouped by type (Entertainment, Sports, …), then the provider's own categories.
  const byGenre = useMemo(() => {
    const m = new Map();
    for (const it of live.items) {
      const g = it.genre || 'entertainment';
      if (!m.has(g)) m.set(g, []);
      m.get(g).push(it);
    }
    return m;
  }, [live]);
  const channels = useMemo(() => {
    if (catId === '__all') return live.items;
    if (catId === '__fav') return favs;
    if (catId.startsWith('g:')) return byGenre.get(catId.slice(2)) || [];
    return live.byCat.get(catId) || [];
  }, [catId, live, favs, byGenre]);
  const cats = useMemo(
    () => [
      { id: '__all', name: 'All channels' },
      { id: '__fav', name: 'Favourites' },
      ...GENRES.filter(([g]) => byGenre.get(g)?.length).map(([g, name]) => ({ id: `g:${g}`, name, genre: true })),
      // Your country's categories first (device language, e.g. en-GB → "UK | …").
      ...orderCats(live.cats, homeCountry).map((c, i) => (i === 0 ? { ...c, gap: true } : c)),
    ],
    [live, byGenre, homeCountry]
  );

  // ---- clock / time window ----
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  // Channels your provider records (catch-up): the guide goes back a day.
  const hasArchive = useMemo(() => channels.some((c) => c.archive), [channels]);
  const minStart = floorSlot(now - (hasArchive ? CATCHUP_HOURS * 3600e3 : 0));
  const [winStart, setWinStart] = useState(() => floorSlot(Date.now()));
  const ws = Math.max(winStart, minStart);
  const winEnd = ws + WINDOW;

  // ---- rows ----
  const [row, setRow] = useState(() => Math.min(memory.row, Math.max(0, channels.length - 1)));
  const [cursor, setCursor] = useState(now);
  const [visibleRows, setVisibleRows] = useState(8);
  const [top, setTop] = useState(() => Math.max(0, row - 3));
  const gridRef = useRef(null);
  const wantFocus = useRef(true);

  useLayoutEffect(() => {
    const el = gridRef.current;
    const measure = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      setVisibleRows(Math.max(1, Math.floor(el.clientHeight / (ROW_REM * rem))));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);

  const shown = useMemo(() => channels.slice(top, top + visibleRows), [channels, top, visibleRows]);
  const focusedChannel = channels[row];
  const scheduleOf = useSchedules(shown, focusedChannel, hasArchive ? CATCHUP_HOURS * 3600e3 : 0);

  /** Programmes of a channel, or one placeholder block covering the window. */
  const progsOf = useCallback(
    (ch) => {
      const list = scheduleOf(ch);
      if (!list || !list.length) {
        return [{ start: ws, stop: winEnd, title: list ? 'No programme information' : '', placeholder: true }];
      }
      return list;
    },
    [scheduleOf, ws, winEnd]
  );
  const progAt = (ch, t) => {
    const list = progsOf(ch);
    return list.find((p) => p.start <= t && p.stop > t) || list.find((p) => p.start > t) || list[list.length - 1];
  };
  const focusedProg = focusedChannel ? progAt(focusedChannel, Math.max(cursor, ws)) : null;

  const goRow = (r) => {
    r = Math.max(0, Math.min(channels.length - 1, r));
    setRow(r);
    memory.row = r;
    setTop((t) => (r < t ? r : r >= t + visibleRows ? r - visibleRows + 1 : t));
  };

  // Category change resets the grid.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    setRow(0);
    setTop(0);
    memory.row = 0;
    setCursor(Date.now());
    setWinStart(floorSlot(Date.now()));
  }, [catId]);

  // Move real DOM focus to the focused programme after any cursor change.
  const focusKey = focusedProg ? `${row}:${focusedProg.start}` : null;
  useLayoutEffect(() => {
    if (!wantFocus.current || !focusKey) return;
    const el = gridRef.current?.querySelector(`[data-epg-key="${focusKey}"]`);
    if (el) {
      wantFocus.current = false;
      if (document.activeElement !== el) focusEl(el, { scroll: false });
    }
  });

  const inGrid = () => gridRef.current?.contains(document.activeElement);

  useKeyHandler(
    (action) => {
      // Right from the side menu returns to the programme you were on.
      if (action === 'right' && document.activeElement?.closest('.rail') && focusKey) {
        const el = gridRef.current?.querySelector(`[data-epg-key="${focusKey}"]`);
        if (el) return focusEl(el, { scroll: false });
      }
      if (!inGrid() || !focusedChannel) return false;
      const list = progsOf(focusedChannel);
      const cur = focusedProg;
      switch (action) {
        case 'right': {
          const next = cur.placeholder ? null : list.find((p) => p.start >= cur.stop);
          const target = next ? next.start : cur.placeholder ? ws + WINDOW : cur.stop;
          if (target - now > MAX_AHEAD) return true;
          let w = ws;
          while (target >= w + WINDOW - SLOT / 2) w += SLOT;
          wantFocus.current = true;
          setWinStart(w);
          setCursor(Math.max(target, w));
          return true;
        }
        case 'left': {
          const prev = cur.placeholder ? null : [...list].reverse().find((p) => p.stop <= cur.start && p.stop > minStart);
          if (prev) {
            const t = Math.max(prev.start, minStart);
            wantFocus.current = true;
            setWinStart(t < ws ? Math.max(minStart, floorSlot(t)) : ws);
            setCursor(t);
            return true;
          }
          if (ws > minStart) {
            wantFocus.current = true;
            setWinStart(ws - SLOT);
            setCursor(Math.max(minStart, ws - SLOT));
            return true;
          }
          return focusGroup('rail'); // already at "now": go to the side menu
        }
        case 'up':
          if (row === 0) return false; // into the category chips
          wantFocus.current = true;
          goRow(row - 1);
          return true;
        case 'down':
          wantFocus.current = true;
          goRow(row + 1);
          return true;
        case 'chUp':
        case 'chDown':
          wantFocus.current = true;
          goRow(row + (action === 'chDown' ? visibleRows : -visibleRows));
          return true;
        default:
          return false;
      }
    },
    { priority: 10 }
  );

  // Back: grid → category chips → rail.
  useBack(() => (inGrid() ? focusGroup('live-cats') : false));

  const catTimer = useRef(null);
  const chooseCat = (id, immediate) => {
    clearTimeout(catTimer.current);
    if (id === catId) return;
    const apply = () => {
      memory.cat = id;
      setCatId(id);
    };
    immediate ? apply() : (catTimer.current = setTimeout(apply, 300));
  };
  useEffect(() => () => clearTimeout(catTimer.current), []);

  const slots = [0, 1, 2, 3].map((i) => ws + i * SLOT);
  const nowPct = ((now - ws) / WINDOW) * 100;

  return (
    <div className="guide">
      <Hero channel={focusedChannel} prog={focusedProg} now={now} />

      <div className="guide-chips" data-focus-group="live-cats" data-focus-trap="up">
        {cats.map((c) => (
          <Focusable
            key={c.id}
            className={`chip ${c.id === catId ? 'is-active' : ''} ${c.gap ? 'chip-gap' : ''}`}
            data-focus-default={c.id === catId ? '' : undefined}
            onFocus={() => chooseCat(c.id)}
            onSelect={() => {
              chooseCat(c.id, true);
              wantFocus.current = true;
              requestAnimationFrame(() => {
                const el = gridRef.current?.querySelector('[data-epg-key]');
                if (el) focusEl(el, { scroll: false });
              });
            }}
          >
            {c.name}
          </Focusable>
        ))}
      </div>

      <div className="guide-timeline">
        <div className="guide-day">{dayLabel(ws)}</div>
        <div className="guide-slots">
          {slots.map((t) => (
            <span key={t} style={{ left: `${((t - ws) / WINDOW) * 100}%` }}>
              {clock(t)}
            </span>
          ))}
          {nowPct >= 0 && nowPct <= 100 && <i className="guide-now-cap" style={{ left: `${nowPct}%` }} />}
        </div>
      </div>

      <div className="guide-grid" ref={gridRef} data-focus-group="live-grid">
        {channels.length === 0 && (
          <p className="empty big">{catId === '__fav' ? 'Hold OK (or press F) on any channel to add it to Favourites.' : 'No channels'}</p>
        )}
        {shown.map((ch, i) => (
          <GuideRow
            key={ch.id}
            ch={ch}
            rowIndex={top + i}
            focusedRow={top + i === row}
            focusedStart={top + i === row ? focusedProg?.start : null}
            progs={progsOf(ch)}
            ws={ws}
            winEnd={winEnd}
            now={now}
            onFocusProg={(p) => {
              const r = top + i;
              if (r !== row) {
                setRow(r);
                memory.row = r;
              }
              setCursor((c) => (p.start <= c && p.stop > c ? c : Math.max(p.start, ws)));
            }}
            // OK on a programme that hasn't started: remind me (again: forget it); otherwise watch.
            onSelect={(p) => {
              if (!p || p.placeholder) return openItem(ch, channels);
              if (p.start > Date.now()) return toggleReminder(p, ch);
              // Finished, on a channel with catch-up: watch it again.
              if (p.stop <= Date.now() && ch.archive) return watchAgain(ch, p);
              if (p.stop <= Date.now()) return toast('This channel doesn’t keep programmes to watch again');
              return openItem(ch, channels);
            }}
          />
        ))}
        {nowPct >= 0 && nowPct <= 100 && <div className="guide-now" style={{ '--now': nowPct / 100, height: `${shown.length * ROW_REM}rem` }} />}
      </div>
    </div>
  );
}

const GuideRow = memo(function GuideRow({ ch, rowIndex, focusedRow, focusedStart, progs, ws, winEnd, now, onFocusProg, onSelect }) {
  const fav = useStore((s) => isFavorite(s.favorites, ch));
  const reminders = useStore((s) => s.reminders);
  const span = winEnd - ws;
  return (
    <div className={`guide-row ${focusedRow ? 'is-focused' : ''}`}>
      <div className="guide-ch">
        <span className="guide-num">{ch.num || ''}</span>
        <LazyImg src={ch.icon} width={160} className="guide-logo" fallback={<Monogram name={shownName(ch)} />} />
        <span className="guide-name">{shownName(ch)}</span>
        {fav && <Icon name="star" size="1rem" className="fav-star" />}
      </div>
      <div className="guide-track">
        {progs
          .filter((p) => p.stop > ws && p.start < winEnd)
          .map((p) => {
            const a = Math.max(p.start, ws);
            const b = Math.min(p.stop, winEnd);
            const live = p.start <= now && p.stop > now;
            const past = !p.placeholder && p.stop <= now;
            return (
              <Focusable
                key={p.start}
                data-epg-key={`${rowIndex}:${p.start}`}
                className={`prog ${live ? 'is-live' : ''} ${past ? (ch.archive ? 'is-past is-catchup' : 'is-past') : ''} ${p.start < ws ? 'cut-left' : ''} ${p.placeholder ? 'is-empty' : ''} ${p.tag ? `tag-${p.tag}` : ''}`}
                style={{ left: `${((a - ws) / span) * 100}%`, width: `${((b - a) / span) * 100}%` }}
                favItem={ch}
                autoFocus={p.start === focusedStart}
                onFocus={() => onFocusProg(p)}
                onSelect={() => onSelect(p)}
              >
                <span className="prog-title">
                  {!p.placeholder && p.start > now && isReminded(reminders, ch.epg, p.start) && (
                    <span className="prog-bell" title="Reminder set">
                      ⏰{' '}
                    </span>
                  )}
                  {p.live && <span className="prog-livebadge">LIVE </span>}
                  {past && ch.archive && (
                    <span className="prog-again" title="Watch again">
                      ↺{' '}
                    </span>
                  )}
                  {p.title}
                </span>
                {!p.placeholder && (
                  <span className="prog-time">
                    {clock(p.start)} – {clock(p.stop)}
                    {live && <span className="prog-left"> · {humanDuration((p.stop - now) / 1000) || '<1m'} left</span>}
                  </span>
                )}
                {live && !p.placeholder && <span className="prog-progress" style={{ width: `${progressPct(a, b, now)}%` }} />}
              </Focusable>
            );
          })}
      </div>
    </div>
  );
});

function Hero({ channel, prog, now }) {
  if (!channel) return <section className="guide-hero" />;
  const real = prog && !prog.placeholder;
  const live = real && prog.start <= now && prog.stop > now;
  const mins = real ? Math.round((prog.start - now) / 60000) : 0;
  const past = real && prog.stop <= now;
  const when = !real
    ? ''
    : live
      ? 'LIVE'
      : past
        ? channel.archive
          ? 'Watch again'
          : 'Ended'
        : mins < 60
          ? `In ${mins} min`
          : `${dayLabel(prog.start)} ${clock(prog.start)}`;
  return (
    <section className="guide-hero">
      <GuideLegend />
      <LazyImg src={channel.icon} width={320} className="hero-logo" fallback={<Monogram name={shownName(channel)} />} />
      <div className="hero-text">
        <div className="hero-meta">
          {when && <span className={`tag ${live ? 'tag-live' : past && channel.archive ? 'tag-again' : 'tag-muted'}`}>{when}</span>}
          <span>
            {channel.num ? `${channel.num} · ` : ''}
            {shownName(channel)}
          </span>
          {real && TAG_LABEL[prog.tag] && <span className={`tag tag-genre tag-${prog.tag}`}>{TAG_LABEL[prog.tag]}</span>}
          {real && prog.live && !live && <span className="tag tag-live">Live broadcast</span>}
          {real && (
            <span className="muted">
              {clock(prog.start)} – {clock(prog.stop)} · {humanDuration((prog.stop - prog.start) / 1000)}
            </span>
          )}
        </div>
        <h1 className="hero-title">{real ? prog.title : prog?.title || channel.name}</h1>
        {live && (
          <div className="progress hero-progress">
            <div style={{ width: `${progressPct(prog.start, prog.stop, now)}%` }} />
          </div>
        )}
        {real && prog.desc && <p className="hero-desc">{prog.desc}</p>}
        {real && !prog.desc && <AiBlurb title={prog.title} channel={channel.name} />}
        {real && channel.archive && (past || live) && <p className="hero-hint muted">{past ? 'OK to watch again' : 'Watching: ≡ → Watch from the start'}</p>}
      </div>
    </section>
  );
}

const CATCHUP_HOURS = 24;

/** UK channels in the UK order are shown without the provider's "UK: " / "UK | " prefix (as on Sky). */
const shownName = (ch) => (ch?.uk ? ch.name.replace(/^\s*[[(|]?\s*(?:UK|GB)\s*[\])|:-]+\s*/i, '') || ch.name : ch?.name || '');

/** Play a finished programme from the provider's recordings. */
function watchAgain(ch, p) {
  const { profileId } = getState();
  api
    .invoke('catchup:play', { profileId, channel: ch, prog: { start: p.start, stop: p.stop, title: p.title, desc: p.desc } })
    .catch((e) => toast(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 5000));
}

const TAG_LABEL = { film: 'Film', sport: 'Sport', news: 'News', kids: 'Kids', series: 'Series' };

/** Colour key for the programme stripes. */
function GuideLegend() {
  return (
    <div className="guide-legend" aria-hidden="true">
      {Object.entries(TAG_LABEL).map(([k, v]) => (
        <span key={k} className={`legend-${k}`}>
          {v}
        </span>
      ))}
    </div>
  );
}

/** No description in the guide: one line from Claude (when AI is on), marked AI. */
function AiBlurb({ title, channel }) {
  const on = useStore((s) => !!s.settings?.aiKey && s.settings?.ai !== false);
  const [text, setText] = useState('');
  useEffect(() => {
    setText('');
    if (!on || !title || title.length < 3) return;
    let cancelled = false;
    // Only for a programme you stay on (not every one you pass).
    const t = setTimeout(() => {
      api
        .invoke('ai:blurb', { title, channel })
        .then((r) => !cancelled && setText(r?.text || ''))
        .catch(() => {});
    }, 900);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [on, title, channel]);
  if (!text) return null;
  return (
    <p className="hero-desc hero-ai">
      <span className="tag tag-muted">AI</span> {text}
    </p>
  );
}
