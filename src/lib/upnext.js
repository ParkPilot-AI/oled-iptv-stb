// "Up next" card rules for episodes (shown by the playback overlay).

export const UP_NEXT_AT = 30; // seconds before the end
export const UP_NEXT_COUNTDOWN = 10;

/**
 * Show the "Up next" card: an episode with a next one, not dismissed — from the
 * start of its credits when they're known (Skip Intro timings), else its last 30 s.
 */
export function upNextShown(st, dismissedKey) {
  if (!st || st.kind !== 'episode' || !st.next || st.error) return false;
  if (!(st.dur > 120) || dismissedKey === `${st.item.kind}:${st.item.id}`) return false;
  const credits = st.segments?.credits?.start;
  if (credits > 0 && st.dur - credits <= 900 && st.pos >= credits) return true;
  return st.dur - st.pos <= UP_NEXT_AT;
}

/**
 * Which skippable part the position is in: 'intro' | 'recap' | null. Offered from
 * its start until 3 s before its end. (Same rule as electron/segments.js activeSegment.)
 */
export function activeSegment(segments, pos) {
  if (!segments || !(pos >= 0)) return null;
  for (const k of ['recap', 'intro']) {
    const s = segments[k];
    if (s && pos >= s.start && pos < s.end - 3) return k;
  }
  return null;
}

/** Sleep timer choices for the player's ≡ menu. */
export const SLEEP_CHOICES = [
  { minutes: 0, label: 'Off' },
  { minutes: 15, label: '15 minutes' },
  { minutes: 30, label: '30 minutes' },
  { minutes: 60, label: '1 hour' },
  { minutes: 90, label: '1½ hours' },
  { minutes: 'end', label: 'End of this episode / film' },
];
