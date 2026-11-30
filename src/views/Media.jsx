// USB & Media: films and shows on USB drives (and other external storage).
// Drives along the top; folders and videos in a poster grid below, with TMDB
// artwork found from the file names when a key is set. OK on a folder opens it,
// Back goes up a folder; OK on a video plays the folder from there (episode
// files play on into the next one), resuming where you left off.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { useStore, play, toast, refreshDrives } from '../lib/store.js';
import { VirtualGrid } from '../components/VirtualGrid.jsx';
import { PillTabs } from '../components/PillTabs.jsx';
import { Focusable } from '../components/Focusable.jsx';
import { LazyImg } from '../components/Cards.jsx';
import { Icon } from '../components/Icons.jsx';
import { useBack } from '../nav/keys.js';
import { focusFirst } from '../nav/spatial.js';
import { useArt, useArtSettings } from '../lib/art.js';

const COLS = 8;
const memory = { drive: null, dir: null };

const gb = (n) => (n >= 1e12 ? `${(n / 1e12).toFixed(1)} TB` : n >= 1e9 ? `${Math.round(n / 1e9)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : '');
const epLabel = (m) => (m?.season != null ? `S${String(m.season).padStart(2, '0')}E${String(m.episode).padStart(2, '0')}` : '');

/** What TMDB should look up for a file or folder name (films by title+year, episodes by show). */
function artTarget(entry) {
  const m = entry.meta || {};
  if (!m.title) return null;
  if (m.season != null) return { kind: 'series', id: `usb:s:${m.title.toLowerCase()}`, name: m.title };
  if (entry.type === 'video' || m.year) return { kind: 'movie', id: `usb:m:${m.title.toLowerCase()}:${m.year}`, name: m.title, year: m.year };
  return null;
}

function MediaCard({ entry, progress, onSelect, onFocus }) {
  const mode = useArtSettings();
  const target = useMemo(() => artTarget(entry), [entry]);
  const art = useArt(target, mode !== 'off');
  const m = entry.meta || {};
  const dir = entry.type === 'dir';
  const title = dir ? entry.name : m.title || entry.name;
  const sub = dir ? 'Folder' : [epLabel(m), m.year, m.quality, gb(entry.size)].filter(Boolean).join(' · ');
  return (
    <Focusable className="poster-card has-caption media-card" onSelect={onSelect} onFocus={onFocus}>
      <div className="card-frame">
        <LazyImg
          src={art?.poster ? [art.poster] : []}
          width={360}
          className="poster-img"
          fallback={
            <div className="card-fallback media-fallback">
              <Icon name={dir ? 'folder' : 'movie'} size="3rem" />
              <span className="fallback-name">{title}</span>
            </div>
          }
        />
        {m.quality && !dir && <span className="media-q">{m.quality}</span>}
        {progress > 0 && (
          <div className="card-progress">
            <div style={{ width: `${Math.min(100, progress)}%` }} />
          </div>
        )}
      </div>
      <div className="poster-title">
        <span>{title}</span>
        {sub && <small>{sub}</small>}
      </div>
    </Focusable>
  );
}

export function Media() {
  const drives = useStore((s) => s.drives || []);
  const progress = useStore((s) => s.progress);
  const mounted = drives.filter((d) => d.mount);
  const drive = mounted.find((d) => d.dev === memory.drive) || mounted[0] || null;
  const [dir, setDir] = useState(() => (drive && memory.dir?.startsWith(drive.mount) ? memory.dir : drive?.mount || null));
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState('');
  const gridRef = useRef(null);
  const focusIndex = useRef(0);
  const wantFocus = useRef(false); // after opening a folder or going up: focus its first item

  useEffect(() => {
    refreshDrives();
  }, []);
  // The drive went away (or a first one arrived): follow it.
  useEffect(() => {
    if (!drive) return setDir(null);
    if (!dir || !dir.startsWith(drive.mount)) setDir(drive.mount);
  }, [drive, dir]);
  const driveDev = drive?.dev || null;
  useEffect(() => {
    memory.drive = driveDev;
  }, [driveDev]);
  useEffect(() => {
    memory.dir = dir;
    if (!dir) return setEntries(null);
    let alive = true;
    setEntries(null);
    setError('');
    api
      .invoke('storage:list', { path: dir })
      .then((list) => {
        if (!alive) return;
        setEntries(list);
        if (wantFocus.current && list.length) {
          wantFocus.current = false;
          requestAnimationFrame(() => focusFirst(document.querySelector('.media .lib-grid')));
        }
      })
      .catch((e) => alive && (setError(e.message), setEntries([])));
    return () => {
      alive = false;
    };
  }, [dir]);

  // Back: up one folder, then the normal Back (side menu).
  useBack(
    () => {
      if (!drive || !dir || dir === drive.mount) return false;
      wantFocus.current = true;
      setDir(dir.replace(/[/\\][^/\\]+[/\\]?$/, '') || drive.mount);
      return true;
    },
    { priority: 20 }
  );

  const videos = useMemo(() => (entries || []).filter((e) => e.type === 'video'), [entries]);
  const open = (e) => {
    if (e.type === 'dir') {
      wantFocus.current = true;
      setDir(e.path);
      return;
    }
    // The whole folder becomes the playlist; episode files play on into the next one.
    const items = videos.map((v) => ({
      kind: 'file',
      id: v.path,
      ext: v.name.split('.').pop(),
      name: v.meta?.season != null ? `${v.meta.title} ${epLabel(v.meta)}` : v.meta?.title || v.name,
      episodic: v.meta?.season != null,
      size: v.size,
    }));
    play(items, Math.max(0, videos.indexOf(e)));
  };
  const eject = async () => {
    try {
      await api.invoke('storage:eject', { dev: drive.dev });
      toast(`“${drive.name}” can be unplugged now`, 5000);
    } catch (e) {
      toast(e.message, 5000);
    }
  };

  const crumbs = drive && dir ? [drive.name, ...dir.slice(drive.mount.length).split(/[/\\]/).filter(Boolean)] : [];
  const tabs = mounted.map((d) => ({ id: d.dev, label: `${d.name}${d.size ? ` · ${gb(d.size)}` : ''}` }));

  return (
    <div className="library2 media">
      <header className="lib-head">
        <h1>USB &amp; Media</h1>
        <span className="muted">{crumbs.join('  ›  ')}</span>
        {drive && (
          <Focusable className="btn btn-small media-eject" onSelect={eject}>
            <Icon name="eject" size="1.1rem" /> Eject
          </Focusable>
        )}
      </header>
      {tabs.length > 1 && (
        <PillTabs
          className="lib-tabs"
          group="media-drives"
          tabs={tabs}
          active={drive?.dev}
          onChange={(id) => {
            memory.drive = id;
            setDir(mounted.find((d) => d.dev === id)?.mount || null);
          }}
        />
      )}
      {!drive ? (
        <p className="empty big">
          {drives.length ? 'Opening the drive…' : 'Plug in a USB drive or hard disk with films or shows. It appears here in a few seconds.'}
        </p>
      ) : (
        <VirtualGrid
          key={dir}
          ref={gridRef}
          className="lib-grid"
          group="media-grid"
          trap="down,right"
          items={entries || []}
          columns={COLS}
          rowHeight={25}
          overscan={1}
          empty={<p className="empty big">{entries === null ? 'Reading the drive…' : error || 'No folders or videos here.'}</p>}
          renderItem={(e, i) => {
            const p = progress[`file:${e.path}`];
            return (
              <MediaCard
                entry={e}
                progress={p && !p.watched && p.dur ? (p.pos / p.dur) * 100 : 0}
                onFocus={() => (focusIndex.current = i)}
                onSelect={() => open(e)}
              />
            );
          }}
        />
      )}
    </div>
  );
}
