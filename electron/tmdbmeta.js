// TMDB details → small labels for the spotlight (Electron-free, unit-tested).

const WEEKDAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];

/**
 * Release cadence for a series, from TMDB's details: 'All episodes streaming' when it
 * has ended, 'New episodes <Day>s' when the next episode is a week or less away,
 * 'New season coming' when one is announced further out, else null.
 */
export function tvBadge(d, now = Date.now()) {
  if (!d) return null;
  if (d.status === 'Ended' || d.status === 'Canceled') return 'All episodes streaming';
  const next = d.next_episode_to_air?.air_date;
  if (next) {
    const t = Date.parse(`${next}T12:00:00Z`);
    if (t - now <= 8 * 864e5 && t >= now - 864e5) return `New episodes ${WEEKDAYS[new Date(t).getUTCDay()]}`;
    return 'New season coming';
  }
  return null;
}

/** UK age rating (BBFC) from TMDB release dates, else the US one, else null. */
export function certification(releaseDates) {
  const pick = (cc) =>
    releaseDates?.results
      ?.find((r) => r.iso_3166_1 === cc)
      ?.release_dates?.map((x) => x.certification)
      .find(Boolean);
  return pick('GB') || pick('US') || null;
}
