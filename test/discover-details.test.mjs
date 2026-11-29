import test from 'node:test';
import assert from 'node:assert/strict';
import { tvBadge, certification } from '../electron/tmdbmeta.js';

const NOW = Date.parse('2026-11-29T10:00:00Z'); // a Sunday

test('TV cadence badge from TMDB details', () => {
  assert.equal(tvBadge({ status: 'Ended' }, NOW), 'All episodes streaming');
  assert.equal(tvBadge({ status: 'Returning Series', next_episode_to_air: { air_date: '2026-12-04' } }, NOW), 'New episodes Fridays');
  assert.equal(tvBadge({ status: 'Returning Series', next_episode_to_air: { air_date: '2027-03-01' } }, NOW), 'New season coming');
  assert.equal(tvBadge({ status: 'Returning Series' }, NOW), null);
  assert.equal(tvBadge(null), null);
});

test('age rating: UK first, then US', () => {
  const rd = {
    results: [
      { iso_3166_1: 'US', release_dates: [{ certification: 'PG-13' }] },
      { iso_3166_1: 'GB', release_dates: [{ certification: '' }, { certification: '12A' }] },
    ],
  };
  assert.equal(certification(rd), '12A');
  assert.equal(certification({ results: [{ iso_3166_1: 'US', release_dates: [{ certification: 'R' }] }] }), 'R');
  assert.equal(certification({ results: [] }), null);
});
