// Adult section (Settings → General → Adult content: Shown): the provider's adult
// films and series, kept out of Movies, TV Shows, Home and Search. When an adult
// PIN is set, it's asked for each time the section is opened.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, openItem, setState, toast } from '../lib/store.js';
import { api } from '../lib/api.js';
import { VirtualGrid } from '../components/VirtualGrid.jsx';
import { PosterCard } from '../components/Cards.jsx';
import { PillTabs } from '../components/PillTabs.jsx';
import { PinDialog } from '../components/AdultSettings.jsx';
import { useBack } from '../nav/keys.js';
import { focusEl, focusGroup, focusFirst } from '../nav/spatial.js';

const COLS = 8;
const memory = { tab: '__recent', index: 0 };

export function Adult() {
  const adult = useStore((s) => s.adult);
  const pinSet = useStore((s) => !!s.settings?.adultPinSet);
  const [unlocked, setUnlocked] = useState(!pinSet);
  const [tab, setTab] = useState(memory.tab);
  const gridRef = useRef(null);

  // Films and series together, as one list per tab.
  const { tabs, lists } = useMemo(() => {
    const vod = adult?.vod;
    const series = adult?.series;
    const all = [...(vod?.items || []), ...(series?.items || [])];
    const lists = new Map([['__recent', [...all].sort((a, b) => (b.added || 0) - (a.added || 0))]]);
    const tabs = [{ id: '__recent', label: 'Recently added' }];
    if (vod?.items.length && series?.items.length) {
      lists.set('__movies', vod.items);
      lists.set('__series', series.items);
      tabs.push({ id: '__movies', label: 'Films' }, { id: '__series', label: 'Series' });
    }
    for (const [kind, sec] of [
      ['m', vod],
      ['s', series],
    ])
      for (const c of sec?.cats || []) {
        lists.set(`${kind}:${c.id}`, sec.byCat.get(c.id) || []);
        tabs.push({ id: `${kind}:${c.id}`, label: c.name });
      }
    return { tabs, lists };
  }, [adult]);
  const items = lists.get(tab) || lists.get('__recent') || [];
  useEffect(() => {
    if (!lists.has(tab)) setTab('__recent');
  }, [lists, tab]);
  useEffect(() => {
    memory.tab = tab;
  }, [tab]);

  useBack(() => {
    if (!document.activeElement?.closest('.lib-grid')) return false;
    const pill = document.querySelector('.lib-tabs .pill.is-active');
    return pill ? focusEl(pill) : focusGroup('adult-tabs');
  });

  if (!adult) {
    return (
      <div className="library2">
        <header className="lib-head">
          <h1>Adult</h1>
        </header>
        <p className="empty big">Adult content is switched off. Turn it on in Settings → General → Adult content.</p>
      </div>
    );
  }
  if (!unlocked) {
    return (
      <div className="library2">
        <header className="lib-head">
          <h1>Adult</h1>
        </header>
        <PinDialog
          title="Enter PIN to open Adult"
          onDone={async (pin) => {
            const ok = await api.invoke('adult:check', { pin }).catch(() => false);
            if (ok) {
              setUnlocked(true);
              requestAnimationFrame(() => focusFirst(document.querySelector('.content')));
            } else {
              toast('Wrong PIN');
              setState({ section: 'home' });
            }
          }}
          onClose={() => setState({ section: 'home' })}
        />
      </div>
    );
  }

  const label = tabs.find((t) => t.id === tab)?.label;
  return (
    <div className="library2 adult-section">
      <header className="lib-head">
        <h1>Adult</h1>
        <span className="muted">
          {label} · {items.length.toLocaleString()} titles
        </span>
      </header>
      <PillTabs
        tabs={tabs}
        active={tab}
        onChange={(t) => {
          setTab(t);
          memory.index = 0;
        }}
        group="adult-tabs"
        className="lib-tabs"
        onSelected={() => focusGroup('adult-grid')}
      />
      <VirtualGrid
        ref={gridRef}
        className="lib-grid"
        group="adult-grid"
        trap="down,right"
        items={items}
        columns={COLS}
        rowHeight={25}
        overscan={1}
        empty={<p className="empty big">Nothing here</p>}
        renderItem={(it, i) => (
          <PosterCard item={it} caption subtitle={it.year || undefined} onFocus={() => (memory.index = i)} onSelect={() => openItem(it, items)} />
        )}
      />
    </div>
  );
}
