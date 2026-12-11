import test from 'node:test';
import assert from 'node:assert/strict';
import { streamBadges, streamHealth } from '../src/lib/streamhealth.js';
import { audioMemory, subMemory, pickRememberedAudio, pickRememberedSub, languageKey } from '../electron/trackmemory.js';
import { localeCountry, catCountry, orderCats } from '../src/lib/region.js';
import { imageSources } from '../electron/imagemirror.js';

test('streamBadges: resolution, HDR, frame rate and sound', () => {
  assert.deepEqual(streamBadges({ width: 3840, height: 2160, gamma: 'pq', fps: 23.976, channels: '5.1' }), ['4K', 'HDR10', '5.1 Surround']);
  assert.deepEqual(streamBadges({ width: 3840, height: 1600, vcodec: 'Dolby Vision', gamma: 'pq' }), ['4K', 'Dolby Vision']);
  assert.deepEqual(streamBadges({ width: 1920, height: 1080, fps: 50, channels: 'stereo' }), ['1080p', '50fps', 'Stereo']);
  assert.deepEqual(streamBadges({ width: 1280, height: 720, fps: 59.94, gamma: 'hlg', channels: '7.1' }), ['720p', 'HLG', '60fps', '7.1 Surround']);
  assert.deepEqual(streamBadges({ width: 720, height: 576, channels: '2ch' }), ['SD', 'Stereo']);
  assert.deepEqual(streamBadges({}), []);
});

test('streamHealth: reconnecting, buffering, weak and good', () => {
  assert.equal(streamHealth(null), null);
  assert.equal(streamHealth({ error: 'x' }).level, 'down');
  assert.deepEqual(streamHealth({ reconnect: { attempt: 2, of: 5 } }), { level: 'reconnecting', label: 'Reconnecting… (2/5)' });
  assert.equal(streamHealth({ buffering: true }).level, 'weak');
  assert.equal(streamHealth({ kind: 'live', cacheSecs: 1.2 }).level, 'weak');
  assert.equal(streamHealth({ kind: 'movie', cacheSecs: 3 }).level, 'weak');
  assert.equal(streamHealth({ kind: 'live', cacheSecs: 6 }).level, 'good');
  assert.equal(streamHealth({ kind: 'live', cacheSecs: 0 }).level, 'good');
});

const T = [
  { id: 1, type: 'audio', lang: 'eng', 'demux-channel-count': 2, selected: true },
  { id: 2, type: 'audio', lang: 'eng', 'demux-channel-count': 6 },
  { id: 3, type: 'audio', lang: 'fre', 'demux-channel-count': 6 },
  { id: 1, type: 'sub', lang: 'en' },
  { id: 2, type: 'sub', lang: 'fr' },
];

test('track memory: remembers language and surround, picks them on the next stream', () => {
  const mem = audioMemory(T, 2);
  assert.deepEqual(mem, { lang: 'en', surround: true });
  assert.equal(pickRememberedAudio(T, mem), 2);
  assert.equal(pickRememberedAudio(T, { lang: 'fr', surround: true }), 3);
  // Already on a fitting track: leave it.
  assert.equal(pickRememberedAudio(T, { lang: 'en', surround: false }), null);
  assert.equal(pickRememberedAudio([T[0]], mem), null);
  assert.equal(audioMemory(T, 99), null);
});

test('track memory: subtitles off or by language', () => {
  assert.deepEqual(subMemory(T, null), { off: true });
  assert.deepEqual(subMemory(T, 2), { lang: 'fr', off: false });
  assert.equal(pickRememberedSub(T, { off: true }), 'no');
  assert.equal(pickRememberedSub(T, { lang: 'fr', off: false }), 2);
  assert.equal(pickRememberedSub(T, { lang: 'de', off: false }), null);
  assert.equal(pickRememberedSub(T, null), null);
  assert.notEqual(languageKey({ audioLang: 'en' }), languageKey({ audioLang: 'fr' }));
});

test('region: device country and category prefixes', () => {
  assert.equal(localeCountry(['en-GB', 'en']), 'GB');
  assert.equal(localeCountry(['en']), null);
  assert.equal(catCountry('UK | Entertainment'), 'GB');
  assert.equal(catCountry('[UK] Kids'), 'GB');
  assert.equal(catCountry('US: Sports'), 'US');
  assert.equal(catCountry('FR - Cinéma'), 'FR');
  assert.equal(catCountry('My Channels'), null);
  assert.equal(catCountry('Sports'), null);
  const cats = [{ name: 'FR | News' }, { name: 'UK | Sports' }, { name: 'Movies' }, { name: 'UK: Kids' }];
  assert.deepEqual(
    orderCats(cats, 'GB').map((c) => c.name),
    ['UK | Sports', 'UK: Kids', 'FR | News', 'Movies']
  );
  assert.equal(orderCats(cats, null), cats);
  assert.equal(orderCats(cats, 'DE'), cats);
});

test('imageSources: GitHub raw logos fall back to the jsDelivr CDN', () => {
  assert.deepEqual(imageSources('https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/united-kingdom/bbc-one-uk.png'), [
    'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/united-kingdom/bbc-one-uk.png',
    'https://cdn.jsdelivr.net/gh/tv-logo/tv-logos@main/countries/united-kingdom/bbc-one-uk.png',
  ]);
  assert.deepEqual(imageSources('http://provider.example/logo.png'), ['http://provider.example/logo.png']);
});
