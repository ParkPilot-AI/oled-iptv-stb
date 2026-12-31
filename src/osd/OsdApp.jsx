// Transparent overlay rendered above the mpv video window. Holds keyboard
// focus during playback, so it owns all player key bindings.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, imgUrl } from '../lib/api.js';
import { favTarget } from '../lib/fav.js';
import { keyAction, setKeyOverrides, overridesFrom } from '../nav/keys.js';
import { clock, epLabel, bitrate } from '../lib/format.js';
import { Icon } from '../components/Icons.jsx';
import { Screensaver } from '../components/Screensaver.jsx';
import { VolumeHud, changeVolume } from '../components/VolumeHud.jsx';
import { applyTheme } from '../lib/theme.js';
import { usePixelShift } from '../components/Modal.jsx';
import { useLiveNav, SurfBanner, GlassGuide } from './LiveNav.jsx';
import { LiveBanner, VodBar, LoadingCard, StreamMeta } from './Bars.jsx';
import { streamHealth } from '../lib/streamhealth.js';
import { findChannel, playingContext, localIso } from '../lib/askmatch.js';
import { channelForReminder } from '../lib/remindmatch.js';
import { startGamepadNav } from '../lib/gamepad.js';
import { upNextShown, UP_NEXT_COUNTDOWN, activeSegment, SLEEP_CHOICES } from '../lib/upnext.js';
import './osd.css';

const cmd = (c) => api.invoke('player:command', c).catch(() => {});
const DIGIT_TUNE_MS = 1200; // typed channel number tunes after this pause (FastZap.kt too)
const SEEK_SETTLE_MS = 350; // held ◀▶: seeks add up and go as one after this pause

/** Playlist index for a typed number: the provider's channel number first, else position. */
export function channelForNumber(playlist, num) {
  const i = playlist.findIndex((c) => c.num === num);
  const j = i >= 0 ? i : num - 1;
  return j >= 0 && j < playlist.length ? playlist[j] : null;
}

/** Bottom-right "Next episode in 10 s" card with the next episode's picture and title. */
function UpNextCard({ st, onTimeout }) {
  const [left, setLeft] = useState(UP_NEXT_COUNTDOWN);
  const fired = useRef(false);
  useEffect(() => {
    if (st.paused) return;
    const t = setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    return () => clearInterval(t);
  }, [st.paused]);
  useEffect(() => {
    if (left === 0 && !fired.current) {
      fired.current = true;
      onTimeout();
    }
  }, [left, onTimeout]);
  const n = st.next;
  const art = n.icon || n.seriesIcon || st.item.seriesIcon;
  return (
    <div className="up-next">
      {art && <img src={imgUrl(art, 480)} alt="" />}
      <div className="up-next-body">
        <div className="up-next-when">{st.paused ? 'Next episode' : `Next episode in ${left} s`}</div>
        <div className="up-next-title">
          {epLabel(n)} {n.name || ''}
        </div>
        <div className="up-next-keys">
          <kbd>OK</kbd> Play now <kbd>Back</kbd> Cancel
        </div>
      </div>
      <i className="up-next-bar" style={{ width: `${(left / UP_NEXT_COUNTDOWN) * 100}%` }} />
    </div>
  );
}

/** "104 — BBC One HD" while typing a channel number. */
function ChannelBadge({ digits, playlist }) {
  const ch = channelForNumber(playlist || [], Number(digits));
  return (
    <div className={`osd-digits ${ch ? '' : 'is-unknown'}`}>
      <span className="osd-digits-num">{digits}</span>
      {ch && <span className="osd-digits-name">— {ch.name}</span>}
    </div>
  );
}

export default function OsdApp() {
  // Buttons taught in Settings → Button mapping work here too.
  useEffect(() => {
    api
      .invoke('settings:get')
      .then((s) => setKeyOverrides(overridesFrom(s)))
      .catch(() => {});
    return api.on('settings:keys', (s) => setKeyOverrides(overridesFrom(s)));
  }, []);
  const [st, setSt] = useState(null);
  useEffect(() => applyTheme(st?.theme), [st?.theme]);
  const [visible, setVisible] = useState(true);
  const [showInfo, setShowInfo] = useState(false);
  // Audio & subtitles menu (the remote's ≡ button): index of the highlighted row, or null.
  const [menuAt, setMenuAt] = useState(null);
  const [favOn, setFavOn] = useState(null); // in the ≡ menu: is this title a favourite?
  const [digits, setDigits] = useState('');
  const [note, setNote] = useState(null);
  const [saver, setSaver] = useState(false);
  const [epg, setEpg] = useState(null);
  const epgRef = useRef(null);
  epgRef.current = epg;
  const [recap, setRecap] = useState(null); // { title, season, episode, kind, label, text }
  const recapRef = useRef(null);
  recapRef.current = recap;
  const [reminder, setReminder] = useState(null); // a reminder banner: { title, channelName, start, … }
  const reminderRef = useRef(null);
  reminderRef.current = reminder;
  const [upNextOff, setUpNextOff] = useState(''); // episode key whose card was dismissed
  const [now, setNow] = useState(Date.now());
  const rootRef = useRef(null);
  const stRef = useRef(null);
  const hideT = useRef(null);
  const digitT = useRef(null);
  const noteT = useRef(null);
  const infoT = useRef(null);
  stRef.current = st;
  usePixelShift(rootRef, 60000);
  const liveNav = useLiveNav(st, cmd);
  const navRef = useRef(liveNav);
  navRef.current = liveNav;

  // Seeking: presses add up (shown at once on the bar) and go to the player as one seek.
  const seekAcc = useRef({ total: 0, t: null, clear: null });
  const [seekPreview, setSeekPreview] = useState(null);
  const seekBy = useCallback((secs) => {
    const s = stRef.current;
    if (!s) return;
    const a = seekAcc.current;
    a.total += secs;
    const end = s.dur > 0 ? s.dur - 1 : Infinity;
    setSeekPreview(Math.max(0, Math.min(end, s.pos + a.total)));
    clearTimeout(a.t);
    clearTimeout(a.clear);
    a.t = setTimeout(() => {
      const total = a.total;
      a.total = 0;
      if (total) cmd({ type: 'seek', seconds: total });
      // Keep the preview until the player has caught up.
      a.clear = setTimeout(() => setSeekPreview(null), 1200);
    }, SEEK_SETTLE_MS);
  }, []);
  useEffect(() => () => clearTimeout(seekAcc.current.t), []);

  // Android: in plain live playback, Channel ± and number keys are handled natively
  // (FastZap.kt) for an instant zap; this page is told what to show.
  const fastOk = !!st && st.kind === 'live' && menuAt == null && !saver && !liveNav.active && !showInfo;
  useEffect(() => {
    window.OnyxNative?.fastZap?.(fastOk);
  }, [fastOk]);
  useEffect(() => () => window.OnyxNative?.fastZap?.(false), []);

  useEffect(() => {
    document.body.classList.add('osd-body');
    return api.on('player:state', (s) => {
      if (s?.active) document.documentElement.style.setProperty('--safe', String(Number(s.overscan) || 0));
      setSt(s?.active ? s : null);
    });
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(t);
  }, []);

  const poke = useCallback(() => {
    setVisible(true);
    clearTimeout(hideT.current);
    hideT.current = setTimeout(() => setVisible(false), (stRef.current?.osdTimeoutSec || 4) * 1000);
  }, []);

  // A programme you set a reminder for is starting: banner for 30 s, OK switches.
  useEffect(
    () =>
      api.on('osd:reminder', (r) => {
        setReminder(r);
        setTimeout(() => setReminder((cur) => (cur === r ? null : cur)), 30000);
      }),
    []
  );
  const watchReminder = useCallback(async (r) => {
    setReminder(null);
    if (stRef.current?.kind === 'live') {
      const list = await api.invoke('player:playlist').catch(() => []);
      const ch = channelForReminder(r, list);
      if (ch) return cmd({ type: 'jump', index: list.indexOf(ch) });
    }
    api.invoke('reminder:watch', r).catch(() => {});
  }, []);

  useEffect(() => {
    const offZap = api.on('osd:fastzap', () => poke());
    const offDigits = api.on('osd:digits', (d) => setDigits(typeof d === 'string' ? d : ''));
    return () => {
      offZap();
      offDigits();
    };
  }, [poke]);

  const flash = useCallback((msg, ms = 2500) => {
    setNote(msg);
    clearTimeout(noteT.current);
    noteT.current = setTimeout(() => setNote(null), ms);
  }, []);

  // One-off messages from the player ("Skipped intro").
  const noticeAt = st?.notice?.at;
  useEffect(() => {
    if (noticeAt && Date.now() - noticeAt < 5000) flash(stRef.current?.notice?.text || '', 2500);
  }, [noticeAt, flash]);

  // Ask ONYX while watching: the player does player things and channel changes;
  // anything else stops playback and opens in the menus (ask:show).
  const askInPlayer = useCallback(
    async (text) => {
      const s = stRef.current;
      flash(`“${text}”…`, 3000);
      const r = await api.invoke('ai:ask', { query: text, context: { now: localIso(), playing: playingContext(s) } }).catch(() => null);
      if (!r) return flash('Ask ONYX isn’t available right now');
      if (r.intent === 'player') {
        const m = await cmd({ type: 'voice', command: r.command, seconds: r.seconds, minutes: r.minutes });
        return flash(m?.message || 'Done');
      }
      if (r.intent === 'unknown') return flash(r.say, 4000);
      if (r.intent === 'channel' && s?.kind === 'live') {
        const list = await api.invoke('player:playlist').catch(() => []);
        const ch = findChannel(r.channel, list);
        if (ch) return cmd({ type: 'jump', index: list.indexOf(ch) });
      }
      api.invoke('ask:show', { query: text, result: r }).catch(() => {});
    },
    [flash]
  );
  useEffect(
    () =>
      api.on('voice:result', (r) => {
        if (!r?.cancelled && r?.text) askInPlayer(r.text);
      }),
    [askInPlayer]
  );

  // New item → show banner, fetch EPG.
  const itemKey = st ? `${st.item.kind}:${st.item.id}` : '';
  useEffect(() => {
    if (!st) return;
    poke();
    setEpg(null);
    if (st.autoNext) flash(`Up next: ${epLabel(st.item)} ${st.item.name || ''}`, 4000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemKey]);

  useEffect(() => {
    if (!st || st.kind !== 'live' || !st.item.epg) return;
    let cancelled = false;
    api
      .invoke('epg:nowNext', { profileId: st.profileId, ids: [st.item.epg] })
      .then((r) => !cancelled && setEpg(r[st.item.epg] || null))
      .catch(() => {});
    return () => (cancelled = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemKey, Math.floor(now / 60000)]);

  // Paused for N minutes → OLED screensaver.
  useEffect(() => {
    if (!st?.paused) return setSaver(false);
    const t = setTimeout(() => setSaver(true), (st.screensaverMin || 3) * 60000);
    return () => clearTimeout(t);
  }, [st?.paused, st?.screensaverMin]);

  useEffect(() => {
    if (!showInfo) return;
    clearTimeout(infoT.current);
    infoT.current = setTimeout(() => setShowInfo(false), 30000);
  }, [showInfo]);

  const toggleFav = useCallback(async () => {
    const s = stRef.current;
    const it = s.item;
    const target = favTarget(it);
    if (!target) return;
    const favs = { live: [], movie: [], series: [], ...(await api.invoke('doc:get', { profileId: s.profileId, name: 'favorites' })) };
    const { k, item } = target;
    const on = favs[k].some((f) => f.id === item.id);
    favs[k] = on ? favs[k].filter((f) => f.id !== item.id) : [item, ...favs[k]];
    await api.invoke('doc:set', { profileId: s.profileId, name: 'favorites', data: favs });
    const what = k === 'series' ? ` “${item.name}”` : '';
    flash(on ? `Removed${what} from Favourites` : `Added${what} to Favourites`);
    return !on;
  }, [flash]);

  const handle = useCallback(
    (e) => {
      const s = stRef.current;
      if (!s) return;
      const action = keyAction(e);
      if (action === 'volUp' || action === 'volDown' || action === 'mute') {
        e.preventDefault?.();
        changeVolume(action);
        return;
      }
      if (saver) {
        setSaver(false);
        return;
      }
      // Reminder banner: OK watches, Back dismisses.
      if (reminderRef.current && (action === 'enter' || action === 'back')) {
        if (action === 'enter') watchReminder(reminderRef.current);
        else setReminder(null);
        e.preventDefault?.();
        return;
      }
      // "Catch me up" panel: OK / Back / ≡ close it.
      if (recapRef.current) {
        if (action === 'enter' || action === 'back' || action === 'menu') setRecap(null);
        e.preventDefault?.();
        return;
      }
      if (action === 'ask') {
        if (window.OnyxNative?.listen?.()) flash('Listening…', 4000);
        else flash('Ask ONYX: use the phone page (Ask ONYX in the menu)', 4000);
        e.preventDefault?.();
        return;
      }
      // Skip Intro / Skip Recap button: OK skips, ▲ skips this series' intros from now on.
      const seg = menuAt == null && !navRef.current.active && !s.autoSkip ? activeSegment(s.segments, s.pos) : null;
      if (seg && (action === 'enter' || action === 'up')) {
        cmd({ type: 'skip-segment', segment: seg });
        if (action === 'up') cmd({ type: 'auto-skip', on: true }).then((x) => x?.message && flash(x.message, 3000));
        e.preventDefault?.();
        return;
      }
      // Audio & subtitles menu: ▲▼ choose, OK picks, Back / ≡ close.
      if (menuAt != null) {
        const rows = menuRows(s, favOn, epgRef.current);
        if (action === 'up' || action === 'down') setMenuAt((i) => (i + (action === 'down' ? 1 : rows.length - 1)) % rows.length);
        else if (action === 'enter') {
          const r = rows[menuAt];
          if (r?.type === 'fav') toggleFav().then((on) => on != null && setFavOn(on));
          else if (r?.type === 'recap') {
            setMenuAt(null);
            setRecap({ ...r.recap, text: null });
            api
              .invoke('ai:recap', r.recap)
              .then((x) => setRecap((cur) => cur && { ...cur, text: x?.text || 'Sorry, I don’t know this one well enough.' }))
              .catch(() => setRecap((cur) => cur && { ...cur, text: 'Ask ONYX isn’t available right now.' }));
          } else if (r?.type === 'catchup') {
            setMenuAt(null);
            cmd(r.id === 'restart' ? { type: 'voice', command: 'restart' } : { type: 'go-live' }).then((x) => x?.message && flash(x.message, 3000));
          } else if (r?.type === 'sleep') cmd({ type: 'sleep-timer', minutes: r.id }).then((x) => flash(x?.message || 'Sleep timer set'));
          else if (r?.type === 'skip') cmd({ type: 'auto-skip', on: !s.autoSkip }).then((x) => flash(x?.message || 'Changed'));
          else if (r) cmd({ type: r.type === 'audio' ? 'set-audio' : 'set-sub', id: r.id }).then((x) => flash(x?.message || 'Changed'));
        } else if (action === 'back' || action === 'menu') setMenuAt(null);
        e.preventDefault?.();
        return;
      }
      // Channel surf / glass guide take ▲▼◀ (and OK/Back while open).
      if (!digits && navRef.current.handle(action, e)) {
        clearTimeout(hideT.current);
        setVisible(false);
        e.preventDefault?.();
        return;
      }
      const live = s.kind === 'live';
      const vod = !live;
      // "Up next" card: OK plays the next episode now, Back dismisses it.
      if (upNextShown(s, upNextOff) && (action === 'enter' || action === 'back')) {
        if (action === 'enter') cmd({ type: 'play-next' });
        else setUpNextOff(`${s.item.kind}:${s.item.id}`);
        e.preventDefault?.();
        return;
      }
      // Trailers: no favourites, channel numbers or zapping.
      if (s.kind === 'trailer' && ['fav', 'digit', 'chUp', 'chDown', 'next', 'prev'].includes(action)) {
        e.preventDefault?.();
        return;
      }

      if (action === 'digit' && live) {
        const d = (digits + e.key).slice(-4);
        setDigits(d);
        clearTimeout(digitT.current);
        digitT.current = setTimeout(() => {
          setDigits('');
          cmd({ type: 'jump-num', num: Number(d) });
        }, DIGIT_TUNE_MS);
        return;
      }

      switch (action) {
        case 'chUp':
        case 'up':
          if (live) cmd({ type: 'zap', delta: 1 });
          else if (action === 'up') seekBy(60);
          else cmd({ type: 'zap', delta: 1 });
          poke();
          break;
        case 'chDown':
        case 'down':
          if (live) cmd({ type: 'zap', delta: -1 });
          else if (action === 'down') seekBy(-60);
          else cmd({ type: 'zap', delta: -1 });
          poke();
          break;
        case 'right':
          if (vod) seekBy(e.repeat ? 30 : 10);
          poke();
          break;
        case 'left':
          if (vod) seekBy(e.repeat ? -30 : -10);
          poke();
          break;
        case 'next':
          if (s.kind === 'episode' || live) cmd({ type: 'zap', delta: 1 });
          break;
        case 'prev':
          if (s.kind === 'episode' || live) cmd({ type: 'zap', delta: -1 });
          break;
        case 'enter':
          if (digits) {
            clearTimeout(digitT.current);
            setDigits('');
            cmd({ type: 'jump-num', num: Number(digits) });
          } else if (vod) {
            // Films and episodes: OK pauses/resumes and shows the bar.
            cmd({ type: 'toggle-pause' });
            poke();
          } else if (visible) {
            clearTimeout(hideT.current);
            setVisible(false);
          } else poke();
          break;
        case 'playPause':
          cmd({ type: 'toggle-pause' });
          poke();
          break;
        case 'back':
          if (e.repeat) break;
          if (showInfo) setShowInfo(false);
          else if (visible) {
            clearTimeout(hideT.current);
            setVisible(false);
          } else if (s.pipOnBack && (live || s.kind === 'trailer')) {
            // Keep watching in a corner while browsing (mini-player).
            cmd({ type: 'dock' });
          } else cmd({ type: 'stop' });
          break;
        case 'stop':
          cmd({ type: 'stop' });
          break;
        case 'sleep':
          api.invoke('system:sleep').catch(() => {});
          break;
        case 'info':
          setShowInfo((v) => !v);
          break;
        case 'menu': {
          // Favourite · Audio · Subtitles. Opens on the favourite row.
          const target = s.kind !== 'trailer' && favTarget(s.item);
          const open = (on) => {
            const rows = menuRows(s, on, epgRef.current);
            if (!rows.length) return flash('Nothing to choose for this stream');
            setFavOn(on);
            setMenuAt(0);
          };
          if (!target) open(null);
          else
            api
              .invoke('doc:get', { profileId: s.profileId, name: 'favorites' })
              .then((favs) => open(!!favs?.[target.k]?.some((f) => f.id === target.item.id)))
              .catch(() => open(false));
          break;
        }
        // Home / logo button: keep watching in the mini-player and open the menus there.
        case 'home':
        case 'logo':
        case 'guide':
          if (s.kind === 'trailer') cmd({ type: 'stop' });
          else cmd({ type: 'dock' });
          api.invoke('ui:navigate', { to: action }).catch(() => {});
          break;
        case 'audio':
          cmd({ type: 'cycle-audio' }).then((r) => flash(r?.message || 'Audio track changed'));
          break;
        case 'subs':
          cmd({ type: 'cycle-sub' }).then((r) => flash(r?.message || 'Subtitles changed'));
          break;
        case 'fav':
          toggleFav();
          break;
        default:
          return;
      }
      e.preventDefault?.();
    },
    [saver, digits, visible, showInfo, poke, flash, toggleFav, upNextOff, menuAt, favOn, seekBy, watchReminder]
  );

  // Controller buttons arrive as key events (A = OK, B = Back, D-pad = arrows).
  useEffect(() => startGamepadNav(), []);

  // A remote button can arrive twice: from the window and from the remote read
  // directly (electron/remote.js → player:key). The second copy within 250 ms is
  // dropped — otherwise ≡ would open the menu and close it again at once.
  const recentKeys = useRef(new Map());
  const once = useCallback((e, src) => {
    if (e.repeat) return true;
    const a = keyAction(e);
    if (!a) return true;
    const now = performance.now();
    const prev = recentKeys.current.get(a);
    recentKeys.current.set(a, { src, t: now });
    return !(prev && prev.src !== src && now - prev.t < 250);
  }, []);

  useEffect(() => {
    const onKey = (e) => once(e, 'window') && handle(e);
    window.addEventListener('keydown', onKey);
    // Keys pressed while the mpv window had focus, and buttons read from the remote.
    const off = api.on('player:key', (key) => {
      const e = { key, repeat: false };
      if (once(e, 'remote')) handle(e);
    });
    return () => {
      window.removeEventListener('keydown', onKey);
      off();
    };
  }, [handle, once]);

  if (!st) return <div className="osd" ref={rootRef} />;
  if (saver) {
    const it0 = st.item;
    return (
      <Screensaver
        title={it0.seriesName || it0.name}
        subtitle={it0.kind === 'episode' ? `${epLabel(it0)} · Paused` : 'Paused'}
        art={it0.seriesIcon || it0.icon}
      />
    );
  }

  const it = st.item;
  const showBar = visible || st.paused;
  return (
    <div className="osd" ref={rootRef}>
      {st.freeze && <img className="osd-freeze" src={st.freeze} alt="" />}
      {!st.started && !st.error && !st.freeze && <LoadingCard st={st} health={streamHealth(st)} />}
      {st.started && st.buffering && !st.error && !st.freeze && (
        <>
          <div className="osd-spinner" />
          {st.reconnect && <div className="osd-reconnect">{streamHealth(st).label}</div>}
        </>
      )}
      {st.freeze && !st.error && (
        <div className="osd-tuning">
          <div className="osd-spinner-sm" />
          Tuning to {st.item.num ? `${st.item.num} · ` : ''}
          {st.item.name}
        </div>
      )}
      {st.error && (
        <div className="osd-error">
          <h2>{st.error}</h2>
          <p>{st.kind === 'live' ? 'Channel Up/Down to switch · Back to exit' : 'Back to exit'}</p>
        </div>
      )}
      <VolumeHud />
      {digits && <ChannelBadge digits={digits} playlist={liveNav.playlist} />}
      {note && <div className="osd-note">{note}</div>}
      {showInfo && <StreamInfo st={st} />}
      {reminder && (
        <div className="osd-reminder">
          <span className="osd-reminder-tag">⏰ Starting now</span>
          <b>{reminder.title}</b>
          <span className="muted">{reminder.channelName}</span>
          <span className="osd-skip-hint">OK watch · Back dismiss</span>
        </div>
      )}
      {recap && (
        <div className="osd-recap">
          <h3>
            {recap.label} <span className="muted">· {recap.title}</span>
          </h3>
          <p>{recap.text || 'Thinking…'}</p>
          <p className="osd-tracks-hint">OK or Back to close</p>
        </div>
      )}
      {menuAt != null && <TrackMenu rows={menuRows(st, favOn, epg)} at={menuAt} />}
      {visible && <div className="osd-clock">{clock(now)}</div>}
      {liveNav.surf != null && <SurfBanner nav={liveNav} current={it} />}
      {liveNav.guide != null && <GlassGuide nav={liveNav} currentIndex={st.index} />}
      {upNextShown(st, upNextOff) && <UpNextCard st={st} onTimeout={() => cmd({ type: 'play-next' })} />}
      {!st.autoSkip && menuAt == null && !liveNav.active && activeSegment(st.segments, st.pos) && <SkipButton segment={activeSegment(st.segments, st.pos)} />}
      {st.sleep?.at && st.sleep.at - now < 60000 && <SleepWarning at={st.sleep.at} />}
      {showBar && !liveNav.active && (st.kind === 'live' ? <LiveBanner st={st} epg={epg} now={now} /> : <VodBar st={st} previewPos={seekPreview} />)}
      {showBar && !liveNav.active && st.started && <StreamMeta st={st} />}
      {st.paused && !visible && (
        <div className="osd-paused">
          <Icon name="pause" size="3rem" />
        </div>
      )}
    </div>
  );
}

function SkipButton({ segment }) {
  return (
    <div className="osd-skip">
      <span className="osd-skip-btn">{segment === 'recap' ? 'Skip Recap' : 'Skip Intro'}</span>
      <span className="osd-skip-hint">OK · ▲ always skip for this series</span>
    </div>
  );
}

function SleepWarning({ at }) {
  const [left, setLeft] = useState(Math.max(0, Math.round((at - Date.now()) / 1000)));
  useEffect(() => {
    const t = setInterval(() => setLeft(Math.max(0, Math.round((at - Date.now()) / 1000))), 1000);
    return () => clearInterval(t);
  }, [at]);
  return <div className="osd-sleepwarn">Sleep timer: turning off in {left} s · ≡ to change</div>;
}

/** Rows of the audio & subtitles menu: audio tracks, then "Off" and the subtitle tracks. */
function trackRows(st) {
  const t = st?.tracks || { audio: [], sub: [] };
  const label = (x, n) =>
    [x.title || (x.lang ? x.lang.toUpperCase() : `Track ${n}`), x.lang && x.title ? x.lang.toUpperCase() : '', x.codec].filter(Boolean).join(' · ');
  const audio = t.audio.length ? t.audio.map((x, n) => ({ type: 'audio', id: x.id, label: label(x, n + 1), selected: x.selected })) : [];
  const sub = t.sub.length
    ? [
        { type: 'sub', id: null, label: 'Off', selected: !t.sub.some((x) => x.selected) },
        ...t.sub.map((x, n) => ({ type: 'sub', id: x.id, label: label(x, n + 1), selected: x.selected })),
      ]
    : [];
  return [...audio, ...sub];
}

/** The ≡ menu while watching: favourite (when known), then audio and subtitle tracks. */
function menuRows(st, favOn, epg) {
  const target = st?.kind !== 'trailer' && favTarget(st?.item);
  const fav =
    target && favOn != null
      ? [
          {
            type: 'fav',
            id: 'fav',
            label: `${favOn ? 'Remove from Favourites' : 'Add to Favourites'}${target.k === 'series' ? ` (${target.item.name})` : ''}`,
            star: favOn,
          },
        ]
      : [];
  const skip =
    st?.kind === 'episode'
      ? [{ type: 'skip', id: 'skip', label: `Skip intros automatically${st.item?.seriesName ? ` (${st.item.seriesName})` : ''}`, selected: !!st.autoSkip }]
      : [];
  const cur = st?.sleep ? (st.sleep.end ? 'end' : null) : 0;
  const sleepLeft = st?.sleep?.at ? Math.max(1, Math.round((st.sleep.at - Date.now()) / 60000)) : null;
  const sleep = st?.kind === 'trailer' ? [] : SLEEP_CHOICES.map((c) => ({ type: 'sleep', id: c.minutes, label: c.label, selected: c.minutes === cur }));
  if (sleepLeft) sleep[0] = { ...sleep[0], label: `Off (${sleepLeft} min left)` };
  // AI recap: "Catch me up" (episodes), "What's it about?" (films), "What's this?" (live, from the guide).
  const it = st?.item;
  const recapArg =
    !st?.aiOn || !it
      ? null
      : it.kind === 'episode'
        ? {
            title: it.seriesName,
            season: it.season,
            episode: it.episode,
            kind: 'tv',
            label: it.season === 1 && it.episode === 1 ? 'What’s it about?' : 'Catch me up',
          }
        : it.kind === 'movie'
          ? { title: it.name, kind: 'movie', label: 'What’s it about?' }
          : it.kind === 'live' && epg?.now?.title
            ? { title: epg.now.title, kind: 'live', label: 'What’s this?' }
            : null;
  const recap = recapArg ? [{ type: 'recap', id: 'recap', label: recapArg.label, recap: recapArg }] : [];
  // Catch-up: restart the programme on now (channels the provider records), or go back to live.
  const catchup =
    it?.kind === 'live' && it.archive && epg?.now?.start && epg.now.start < Date.now()
      ? [{ type: 'catchup', id: 'restart', label: `Watch from the start (${epg.now.title})` }]
      : it?.kind === 'catchup'
        ? [{ type: 'catchup', id: 'live', label: `Back to live (${it.channelName || 'channel'})` }]
        : [];
  return [...fav, ...catchup, ...recap, ...trackRows(st), ...skip, ...sleep];
}

const MENU_HEADS = { fav: 'Favourites', catchup: 'Catch-up', recap: 'About this', audio: 'Audio', sub: 'Subtitles', skip: 'Intros', sleep: 'Sleep timer' };

function TrackMenu({ rows, at }) {
  let last = null;
  return (
    <div className="osd-tracks">
      {rows.map((r, i) => {
        const head = r.type !== last ? <h3 key={`h-${r.type}`}>{MENU_HEADS[r.type]}</h3> : null;
        last = r.type;
        return [
          head,
          <div key={`${r.type}-${r.id}`} className={`osd-track ${i === at ? 'is-at' : ''} ${r.selected ? 'is-on' : ''}`}>
            <span className="osd-track-tick">{r.type === 'fav' ? (r.star ? '★' : '☆') : r.selected ? '✓' : ''}</span>
            {r.label}
          </div>,
        ];
      })}
      <p className="osd-tracks-hint">▲▼ choose · OK select · Back close</p>
    </div>
  );
}

const HDR_OUT = {
  on: 'On',
  pending: 'Switching…',
  tv: 'Off: TV not offering HDR on this input (TV setting: HDMI HDR)',
  box: "Off: the TV can do HDR, but this box's video output can't",
  unknown: 'Off: HDR not available on this connection',
  failed: 'Off: the TV refused the switch',
  setting: 'Off (Settings → Picture → HDR on the TV)',
};

function StreamInfo({ st }) {
  const i = st.info || {};
  const rows = [
    ['Resolution', i.width ? `${i.width}×${i.height}${i.source ? ` · ${i.source}` : ''}` : '—'],
    ...(i.labelNote ? [['Channel label', i.labelNote]] : []),
    ...(i.upscale ? [['Upscaling', i.upscale]] : []),
    ['Video', i.vcodec || '—'],
    ['Frame rate', i.fps ? `${Number(i.fps).toFixed(2)} fps` : '—'],
    ['TV refresh', i.displayFps ? `${Number(i.displayFps).toFixed(2)} Hz` : '—'],
    ['Dropped frames', i.dropped != null ? String(i.dropped) : '—'],
    ['Video bitrate', bitrate(i.vbitrate)],
    ['Audio', `${i.acodec || '—'}${i.channels ? ` · ${i.channels}` : ''}`],
    ['Audio bitrate', bitrate(i.abitrate)],
    ['HW decoding', i.hwdec === 'no' && i.hwdecWhy ? `no: ${i.hwdecWhy}` : i.hwdec || '—'],
    ...(i.hwdecNote ? [['Decoder note', i.hwdecNote]] : []),
    ['Pixel format', [i.pixfmt, i.gamma].filter(Boolean).join(' · ') || '—'],
    ...(i.hdrOut ? [['HDR to the TV', HDR_OUT[i.hdrOut] || i.hdrOut]] : []),
    ['Buffer', `${(st.cacheSecs || 0).toFixed(1)} s`],
  ];
  return (
    <div className="osd-info">
      <h3>Stream info</h3>
      {rows.map(([k, v]) => (
        <div key={k} className="osd-info-row">
          <span className="muted">{k}</span>
          <span>{v}</span>
        </div>
      ))}
    </div>
  );
}
