// Channel logos that never leave a blank: a typographic monogram (initials on a
// badge tinted per channel) stands in while a logo loads, when it fails, or when it
// takes too long. No store imports: the player overlay uses these too.
import { useEffect, useState } from 'react';
import { imgUrl } from '../lib/api.js';

// An image that hasn't arrived after this long counts as failed.
export const IMG_TIMEOUT_MS = 8000;

// "UK | BBC One HD" → "BBC One HD": provider prefixes don't belong in a monogram.
export const cleanName = (name) => String(name || '?').replace(/^[A-Z]{2,3}\s*[|:-]\s*/, '');

export const initials = (name) =>
  cleanName(name)
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase() || '?';

/** Hue (0–359) from a name: each channel keeps its own colour. */
export function nameHue(name) {
  let h = 0;
  for (const c of String(name || '')) h = (h * 31 + c.codePointAt(0)) % 360;
  return h;
}

export function Monogram({ name, className = '' }) {
  return (
    <span className={`monogram ${className}`} style={{ '--mono-hue': nameHue(cleanName(name)) }} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

/** A channel's logo (eager, for the overlay), the monogram underneath until it has loaded. */
export function ChannelLogo({ ch, size = 240 }) {
  const url = ch?.icon ? imgUrl(ch.icon, size) : null;
  const [state, setState] = useState('loading'); // loading | ok | failed
  useEffect(() => {
    setState('loading');
    if (!url) return;
    const t = setTimeout(() => setState((s) => (s === 'loading' ? 'failed' : s)), IMG_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [url]);
  return (
    <span className="channel-logo-wrap">
      {state !== 'ok' && <Monogram name={ch?.name} />}
      {url && state !== 'failed' && (
        <img key={url} src={url} alt="" className={state === 'ok' ? 'is-loaded' : ''} onLoad={() => setState('ok')} onError={() => setState('failed')} />
      )}
    </span>
  );
}
