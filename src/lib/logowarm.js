// Fetch a few logos ahead (favourites first) while the app is idle, so they're in
// the image cache before you scroll to them. Small batches, never more than `max`:
// the logo host rate-limits, and visible tiles load on their own anyway.
import { imgUrl } from './api.js';

const done = new Set();
const idle = (cb) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(cb, { timeout: 2000 }) : setTimeout(cb, 200));

export function warmLogos(items, { width = 240, max = 60, batch = 6 } = {}) {
  const urls = [];
  for (const it of items || []) {
    if (!it?.icon) continue;
    const u = imgUrl(it.icon, width);
    if (u && !done.has(u)) {
      done.add(u);
      urls.push(u);
    }
    if (urls.length >= max) break;
  }
  let i = 0;
  const next = () => {
    if (i >= urls.length) return;
    const chunk = urls.slice(i, (i += batch));
    let left = chunk.length;
    for (const u of chunk) {
      const img = new Image();
      img.decoding = 'async';
      img.onload = img.onerror = () => --left === 0 && idle(next);
      img.src = u;
    }
  };
  idle(next);
}
