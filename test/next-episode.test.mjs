import test from 'node:test';
import assert from 'node:assert/strict';
import { nextEpisodeIn, withUpNext, epShort } from '../src/lib/nextEpisode.js';

const list = [
  { id: 1, season: 1, episode: 1 },
  { id: 2, season: 1, episode: 2 },
  { id: 3, season: 2, episode: 1 },
];

test('next episode: same season, then the first of the next season, none after the last', () => {
  assert.equal(nextEpisodeIn(list, { id: 1 }).id, 2);
  assert.equal(nextEpisodeIn(list, { id: '2' }).id, 3); // across seasons; ids may be strings
  assert.equal(nextEpisodeIn(list, { id: 3 }), null);
  assert.equal(nextEpisodeIn(list, { id: 99 }), null);
});

test('up next is added once, and never over an episode already started or watched', () => {
  const p = withUpNext({}, list[1], 1000);
  assert.deepEqual(p['episode:2'], { key: 'episode:2', pos: 0, dur: 0, watched: false, upNext: true, updatedAt: 1001, item: list[1] });
  assert.equal(withUpNext(p, list[1]), null);
  assert.equal(withUpNext({ 'episode:2': { pos: 300 } }, list[1]), null);
  assert.equal(withUpNext({ 'episode:2': { pos: 0, watched: true } }, list[1]), null);
  assert.equal(epShort(list[2]), 'S02 • E01');
});
