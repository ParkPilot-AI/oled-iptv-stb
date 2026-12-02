// English descriptions (Settings → Library → Claude): TMDB's British English
// overview first, else the provider's plot — translated by Claude when it isn't
// English (electron/ai.js; cached there and here).
import { useEffect, useState } from 'react';
import { api } from './api.js';
import { useStore } from './store.js';

const cache = new Map();

/** Is the AI (English) setting on with a key? */
export const useAiOn = () => useStore((s) => !!s.settings?.aiKey && s.settings?.ai !== false);

/** Which description to show: TMDB's en-GB overview wins when English is wanted. */
export function pickPlot(providerPlot, tmdbOverview, aiOn) {
  const p = String(providerPlot || '').trim();
  const t = String(tmdbOverview || '').trim();
  return aiOn ? t || p : p || t;
}

/** `text` in British English (the original until the translation arrives). */
export function useEnglish(text) {
  const on = useAiOn();
  const t = String(text || '');
  const [out, setOut] = useState(() => cache.get(t) ?? t);
  useEffect(() => {
    if (!on || !t.trim()) return setOut(t);
    if (cache.has(t)) return setOut(cache.get(t));
    setOut(t);
    let alive = true;
    api
      .invoke('ai:english', { text: t })
      .then((r) => {
        const en = r?.text || t;
        cache.set(t, en);
        if (alive) setOut(en);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [t, on]);
  return out;
}
