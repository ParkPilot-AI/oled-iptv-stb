// Start-up animation (in place of the spinner).
//   0.0 s  the "O" fades up out of black
//   0.6 s  N Y X slide out of it, left to right, into the full wordmark
//   1.3 s  a warm gleam sweeps across the letters
//   1.5 s  a hairline draws out underneath; a soft shimmer then travels along it
//          while loading carries on, and the status text fades in.
// Everything moves with transform / opacity only, so it keeps running smoothly
// while the app is busy loading the playlist (clip-path / background-position
// animations stall when the main thread is busy).
//
// StartupIntro is one overlay for the whole start (Starting… → Loading playlist…
// → Home): it stays up until the intro has played through, then fades out over
// whatever is ready. LogoIntro settled = the finished logo (later loading screens).
import { useEffect, useState } from 'react';
import wordmark from '../assets/onyx-wordmark.png';
import { useStore } from '../lib/store.js';

const INTRO_MS = 2300; // the logo has fully formed and gleamed
const FADE_MS = 450;
let introDone = false; // once per launch

export function LogoIntro({ text, settled = false }) {
  return (
    <div className={`logo-intro ${settled ? 'is-settled' : ''}`} role="status" aria-label={text || 'Starting ONYX'}>
      <div className="logo-intro-word">
        <div className="logo-intro-letters" style={{ '--logo': `url(${wordmark})` }}>
          <span className="logo-intro-cover" />
          <span className="logo-intro-gleam" />
        </div>
      </div>
      <div className="logo-intro-line">
        <span />
      </div>
      <p className="logo-intro-text">{text}</p>
    </div>
  );
}

/** Has the start-up intro already played this launch? (Later loading screens show the settled logo.) */
export const introPlayed = () => introDone;

export function StartupIntro() {
  const boot = useStore((s) => s.boot);
  const stage = useStore((s) => s.catalogStatus?.stage);
  const failed = useStore((s) => !!s.catalogStatus?.error);
  const [phase, setPhase] = useState(introDone ? 'gone' : 'playing'); // playing → held → fading → gone
  useEffect(() => {
    if (phase !== 'playing') return undefined;
    const t = setTimeout(() => setPhase('held'), INTRO_MS);
    return () => clearTimeout(t);
  }, [phase]);
  // Fade out once the intro has played and the app has something to show
  // (Home, the profile picker, the login form or a playlist error).
  const loading = (boot === 'loading' || boot === 'catalog') && !failed;
  useEffect(() => {
    if (phase === 'held' && !loading) setPhase('fading');
  }, [phase, loading]);
  useEffect(() => {
    if (phase !== 'fading') return undefined;
    const t = setTimeout(() => {
      introDone = true;
      setPhase('gone');
    }, FADE_MS);
    return () => clearTimeout(t);
  }, [phase]);
  if (phase === 'gone') return null;
  const text = boot === 'catalog' ? stage || 'Loading playlist…' : 'Starting…';
  return (
    <div className={`startup-intro ${phase === 'fading' ? 'is-fading' : ''}`}>
      <LogoIntro text={text} />
    </div>
  );
}
