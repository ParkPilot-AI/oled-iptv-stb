import test from 'node:test';
import assert from 'node:assert/strict';
import { watchedFilms, nextInCollection } from '../src/lib/collections.js';

test('watchedFilms: watched films, newest first', () => {
  const progress = {
    a: { watched: true, updatedAt: 1, item: { kind: 'movie', id: 1 } },
    b: { watched: true, updatedAt: 3, item: { kind: 'movie', id: 2 } },
    c: { watched: false, updatedAt: 5, item: { kind: 'movie', id: 3 } },
    d: { watched: true, updatedAt: 4, item: { kind: 'episode', id: 4 } },
  };
  assert.deepEqual(
    watchedFilms(progress).map((f) => f.id),
    [2, 1]
  );
});

test('nextInCollection: the next unwatched part after one you watched', () => {
  const parts = [{ id: 1 }, { id: 2 }, { id: 3 }];
  assert.equal(nextInCollection(parts, new Set([1])).id, 2);
  assert.equal(nextInCollection(parts, new Set([1, 2])).id, 3);
  assert.equal(nextInCollection(parts, new Set([1, 2, 3])), null);
  // Watched only the last one: start from the beginning.
  assert.equal(nextInCollection(parts, new Set([3])).id, 1);
});
