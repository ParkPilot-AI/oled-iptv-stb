// The playback bars drawn by the OSD: live channel banner and the film/episode bar.
import { imgUrl } from '../lib/api.js';
import { clock, duration, progressPct, epLabel } from '../lib/format.js';
import { Icon } from '../components/Icons.jsx';
import { ChannelLogo, Monogram } from '../components/Monogram.jsx';
import { streamBadges, streamHealth } from '../lib/streamhealth.js';

export function LiveBanner({ st, epg, now }) {
  const it = st.item;
  const n = epg?.now;
  const nx = epg?.next;
  return (
    <div className="osd-banner">
      <div className="osd-logo">
        <ChannelLogo ch={it} size={240} />
      </div>
      <div className="osd-main">
        <div className="osd-title">
          {it.num ? <span className="osd-num">{it.num}</span> : null}
          {it.name}
          <span className="osd-pos muted">
            {st.index + 1}/{st.total}
          </span>
        </div>
        {n ? (
          <>
            <div className="osd-now">
              <span className="tag">NOW</span> {n.title}
              <span className="muted">
                {clock(n.start)} – {clock(n.stop)}
              </span>
            </div>
            <div className="progress">
              <div style={{ width: `${progressPct(n.start, n.stop, now)}%` }} />
            </div>
          </>
        ) : (
          <div className="osd-now muted">No programme information</div>
        )}
        {nx && (
          <div className="osd-next muted">
            Next {clock(nx.start)} · {nx.title}
          </div>
        )}
      </div>
    </div>
  );
}

/** Title line for the bar: episodes show the series, trailers say so. */
export function vodTitle(it) {
  if (it.kind === 'trailer') return `${it.name} · Trailer`;
  return it.kind === 'episode' ? it.seriesName || it.name : it.name;
}

export function VodBar({ st, previewPos = null }) {
  const it = st.item;
  const pos = previewPos ?? st.pos;
  const pct = st.dur ? (pos / st.dur) * 100 : 0;
  const sub = it.kind === 'episode' ? `${epLabel(it)}${it.name ? ` · ${it.name}` : ''}` : '';
  return (
    <div className="osd-banner osd-vod">
      <div className="osd-main">
        <div className="osd-title">
          <Icon name={st.paused ? 'pause' : 'play'} size="1.8rem" /> {vodTitle(it)}
        </div>
        {sub && <div className="osd-now muted">{sub}</div>}
        <div className="progress big">
          <div style={{ width: `${pct}%` }} />
        </div>
        <div className="osd-times">
          <span className={previewPos != null ? 'osd-seeking' : ''}>{duration(pos)}</span>
          <span className="muted">{st.dur ? `-${duration(st.dur - pos)} · ends ${clock(Date.now() + (st.dur - pos) * 1000)}` : ''}</span>
          <span>{duration(st.dur)}</span>
        </div>
      </div>
    </div>
  );
}

/** Stream health dot and badges under the bar: ● Good connection · 4K · HDR10 · 5.1 Surround. */
export function StreamMeta({ st }) {
  const h = streamHealth(st);
  const badges = streamBadges(st.info);
  if (!h && !badges.length) return null;
  return (
    <div className="osd-meta">
      {h && (
        <span className={`osd-health is-${h.level}`}>
          <i />
          {h.label}
        </span>
      )}
      {badges.map((b) => (
        <span key={b} className="osd-badge">
          {b}
        </span>
      ))}
    </div>
  );
}

/** Before the first picture: the channel or title on a branded card instead of black. */
export function LoadingCard({ st, health }) {
  const it = st.item;
  const art = it.kind === 'live' ? null : it.backdrop || it.seriesIcon || it.icon;
  return (
    <div className="osd-loading">
      {art && <img className="osd-loading-art" src={imgUrl(art, 1280)} alt="" />}
      <div className="osd-loading-card">
        <div className="osd-loading-logo">{it.kind === 'live' ? <ChannelLogo ch={it} size={240} /> : <Monogram name={vodTitle(it)} />}</div>
        <div className="osd-loading-body">
          <div className="osd-loading-title">
            {it.num ? <span className="osd-num">{it.num}</span> : null}
            {vodTitle(it)}
          </div>
          <div className="osd-loading-status">{health?.level === 'reconnecting' ? health.label : 'Connecting…'}</div>
          <div className="osd-loading-bar">
            <i />
          </div>
        </div>
      </div>
    </div>
  );
}
