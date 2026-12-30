// Home: hub tabs over the spotlight. "Featured" follows the layout in
// lib/layout.js: new episodes of your shows and the biggest new releases in the
// spotlight, then Continue Watching, Top 10 Today, Because You Watched, and
// New & Noteworthy (new viewers get Most Popular and Staff Picks instead).
import { useMemo, useRef, useState } from 'react';
import { useStore, continueWatching } from '../lib/store.js';
import { PillTabs, useTabCycle } from '../components/PillTabs.jsx';
import { Hub } from '../components/Hub.jsx';
import { focusFirst } from '../nav/spatial.js';
import { useDiscover, useBecauseYouWatched, usePickedForYou } from '../lib/discover.js';
import { useCompleteCollections } from '../lib/collections.js';
import { useNewEpisodes } from '../lib/newepisodes.js';
import { homeLayout } from '../lib/layout.js';

const HOME_LISTS = ['trending', 'trending_day', 'popular', 'top_rated'];

const N = 24;
const TABS = [
  { id: 'featured', label: 'Featured' },
  { id: 'continue', label: 'Continue Watching' },
  { id: 'recent', label: 'Recently Added' },
  { id: 'favs', label: 'Favourites' },
];
const memory = { tab: 'featured' };

export function Home() {
  const catalog = useStore((s) => s.catalog);
  const progress = useStore((s) => s.progressShown);
  const favs = useStore((s) => s.favorites);
  const [tab, setTab] = useState(memory.tab);
  const hubRef = useRef(null);
  const movies = useDiscover('movie', HOME_LISTS);
  const shows = useDiscover('tv', HOME_LISTS);
  const byw = useBecauseYouWatched(1);
  const picks = usePickedForYou();
  const nextParts = useCompleteCollections();
  const newEps = useNewEpisodes();

  const cw = useMemo(() => continueWatching(progress).slice(0, N), [progress]);

  const changeTab = (id) => {
    memory.tab = id;
    setTab(id);
  };
  const focusRows = () => requestAnimationFrame(() => focusFirst(hubRef.current?.querySelector('.home-rows') || hubRef.current));
  useTabCycle(TABS, tab, changeTab, focusRows);

  const featured = useMemo(() => {
    const f = homeLayout({
      catalog,
      progress,
      cw,
      m: movies,
      t: shows,
      byw,
      picks,
      liveNow: (favs.live.length ? favs.live : catalog.live?.items || []).slice(0, N),
    });
    // Next parts of film series you've started (TMDB collections).
    if (nextParts.length)
      f.rows.splice(Math.min(3, f.rows.length), 0, { key: 'collections', title: 'Complete the Collection', type: 'poster', items: nextParts, reasons: true });
    // New episodes of series you watch (lib/newepisodes.js): near the top.
    if (newEps.length) f.rows.splice(Math.min(1, f.rows.length), 0, { key: 'new-eps', title: 'New Episodes', type: 'poster', items: newEps, reasons: true });
    return f;
  }, [catalog, progress, cw, movies, shows, byw, picks, favs.live, nextParts, newEps]);

  const rows = useMemo(() => {
    const cwRow = (title, list) => ({ key: `cw-${title}`, title, type: 'cw', items: list });
    const posters = (key, title, items) => ({ key, title, type: 'poster', items: (items || []).slice(0, N) });
    const channels = { key: 'live', title: 'Favourite Channels', type: 'live', items: favs.live.slice(0, N) };
    const recentMovies = catalog.vod.recent.slice(0, N);
    const recentSeries = catalog.series.recent.slice(0, N);
    switch (tab) {
      case 'continue':
        return [
          cwRow(
            'Movies',
            cw.filter((p) => p.item.kind === 'movie')
          ),
          cwRow(
            'Series',
            cw.filter((p) => p.item.kind === 'episode')
          ),
        ];
      case 'recent':
        return [
          posters('rm', 'New Movies', recentMovies),
          posters('rs', 'New Series', recentSeries),
          posters(
            'tr',
            'Top Rated New Releases',
            [...catalog.vod.recent].sort((a, b) => b.rating - a.rating)
          ),
        ];
      case 'favs':
        return [channels, posters('fm', 'Movies', favs.movie), posters('fs', 'Series', favs.series)];
      default:
        return featured.rows;
    }
  }, [tab, cw, favs, catalog, featured]);

  return (
    <div ref={hubRef} className="hub-host">
      <Hub
        rows={rows}
        slides={tab === 'featured' ? featured.slides : null}
        rowsKey={tab}
        tabs={<PillTabs tabs={TABS} active={tab} onChange={changeTab} group="home-tabs" className="home-tabs" onSelected={focusRows} />}
        empty={
          <p className="empty big">
            {tab === 'continue'
              ? 'Nothing in progress yet — start a movie or episode and it will appear here.'
              : tab === 'favs'
                ? 'Hold OK (or press F) on any channel, film or series to add it to Favourites.'
                : 'Nothing here yet.'}
          </p>
        }
      />
    </div>
  );
}
