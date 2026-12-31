// Start-up animation (replaces the spinner while ONYX starts and loads the playlist).
//   0.0 s  the "O" fades up out of black
//   0.6 s  N Y X slide out of it, left to right, into the full wordmark
//   1.3 s  a warm gleam sweeps across the letters
//   1.5 s  a hairline draws out underneath; while loading carries on, a soft
//          shimmer travels along it, and the status text fades in (quick starts
//          never flash text).
// It plays once per launch: a later loading screen (e.g. after switching playlist)
// shows the finished logo straight away. Pure CSS; still with reduced motion.
import { useState } from 'react';
import wordmark from '../assets/onyx-wordmark.png';

let played = false;

export function LogoIntro({ text }) {
  const [settled] = useState(() => {
    const was = played;
    played = true;
    return was;
  });
  return (
    <div className={`logo-intro ${settled ? 'is-settled' : ''}`} role="status" aria-label={text || 'Starting ONYX'}>
      <div className="logo-intro-word" style={{ '--logo': `url(${wordmark})` }}>
        <span className="logo-intro-gleam" />
      </div>
      <div className="logo-intro-line">
        <span />
      </div>
      <p className="logo-intro-text">{text}</p>
    </div>
  );
}
