import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { encodeQr, qrPath } from '../lib/qr.js';

// What the phone sends arrives as this event (electron/main.js, src/android/backend.js).
export const PHONE_EVENTS = { playlist: 'phonelogin:submit', keys: 'phonelink:keys', ask: 'phonelink:ask', sync: 'phonelink:sync' };

/**
 * QR code for typing on a phone: a one-use form served on the home network
 * (electron/phonelogin.js). kind: 'playlist' (Login) | 'keys' (Settings → API keys) | 'ask' (Ask ONYX).
 */
export function PhoneQr({
  kind = 'playlist',
  title = 'Type it on your phone',
  text = 'Scan with your phone’s camera (same Wi-Fi), fill in the details there, and they appear here.',
}) {
  const [url, setUrl] = useState(null);
  const [fwPort, setFwPort] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    const start = () =>
      api
        .invoke('phonelogin:start', { kind })
        .then((r) => {
          if (!live) return;
          setUrl(r?.url || null);
          setFwPort(r?.firewallPort || null);
          setError(r?.error || '');
        })
        .catch((e) => live && setError(e.message || ''));
    start();
    // A new code after each send (the old one is single-use) — except Ask, whose page stays open.
    const off = kind === 'ask' ? () => {} : api.on(PHONE_EVENTS[kind], () => start());
    return () => {
      live = false;
      off();
      api.invoke('phonelogin:stop').catch(() => {});
    };
  }, [kind]);
  if (!url) return error && kind !== 'playlist' ? <p className="phone-qr-error">{error}</p> : null;
  const qr = encodeQr(url);
  const n = qr.size + 8;
  return (
    <aside className="phone-qr">
      <svg viewBox={`0 0 ${n} ${n}`} shapeRendering="crispEdges" role="img" aria-label="QR code">
        <rect width={n} height={n} fill="#fff" />
        <path d={qrPath(qr)} fill="#000" />
      </svg>
      <h3>{title}</h3>
      <p>{text}</p>
      <small>{url.replace(/\/[0-9a-f]+$/, '/…')}</small>
      {fwPort && <small className="phone-qr-hint">Phone can’t open it? This computer’s firewall is on: allow port {fwPort} from your home network.</small>}
    </aside>
  );
}
