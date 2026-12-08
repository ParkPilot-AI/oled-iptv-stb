import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sourceInfo, labelCheck, contentHint, chooseRung, stepDown, rungProps, tooManyDrops, perfKey, SHADER_FILES } from '../electron/upscale.js';
import { parseContentReply } from '../electron/aiText.js';
import { videoProps } from '../electron/mpvprops.js';
import fs from 'node:fs';
import path from 'node:path';

test('sourceInfo: tier and HDR from mpv video-params', () => {
  assert.equal(sourceInfo({ width: 3840, height: 2160, gamma: 'pq' }).label, '4K HDR10');
  assert.equal(sourceInfo({ width: 3840, height: 1600, gamma: 'hlg' }).label, '4K HLG');
  assert.equal(sourceInfo({ width: 1920, height: 800, gamma: 'bt.1886' }).label, '1080p SDR');
  assert.equal(sourceInfo({ width: 1280, height: 720 }).tier, '720p');
  assert.equal(sourceInfo({ width: 720, height: 576 }).tier, 'SD');
  assert.equal(sourceInfo({}).tier, null);
});

test('labelCheck: catches channels whose 4K / HDR tags are wrong', () => {
  const hd = sourceInfo({ width: 1920, height: 1080, gamma: 'bt.1886' });
  const uhd = sourceInfo({ width: 3840, height: 2160, gamma: 'pq' });
  assert.equal(labelCheck('UK: Sky Sports Main Event 4K', hd), 'Labelled 4K, actually 1080p');
  assert.equal(labelCheck('|UK| BBC One UHD HDR', hd), 'Labelled 4K HDR, actually 1080p SDR');
  assert.equal(labelCheck('Dune (2021) 4K HDR', uhd), null);
  assert.equal(labelCheck('BBC One HD', hd), null);
  assert.equal(labelCheck('Channel 4', hd), null, '"Channel 4" is not "4K"');
  assert.equal(labelCheck('UK4K Sport', hd), null, 'only a separate tag counts');
});

test('contentHint: channels by genre, obvious names; films left to Claude', () => {
  assert.equal(contentHint({ kind: 'live', name: 'Cartoonito', genre: 'kids' }), 'animation');
  assert.equal(contentHint({ kind: 'live', name: 'Sky Sports F1', genre: 'sports' }), 'sport');
  assert.equal(contentHint({ kind: 'live', name: 'BBC One', genre: 'entertainment' }), 'live');
  assert.equal(contentHint({ kind: 'episode', name: 'Episode 1', seriesName: 'Attack on Titan (Anime)' }), 'animation');
  assert.equal(contentHint({ kind: 'movie', name: 'Heat (1995)' }), null);
});

test('chooseRung: native 4K untouched, heavier networks only when the frame budget allows', () => {
  const src = (h, fps) => sourceInfo({ width: Math.round((h * 16) / 9), height: h, fps });
  assert.equal(chooseRung({ src: src(2160, 24) }).rung, null);
  assert.equal(chooseRung({ src: src(1080, 24), content: 'live' }).name, 'fsrcnnx8');
  assert.equal(chooseRung({ src: src(576, 25), content: 'live' }).name, 'fsrcnnx16');
  assert.equal(chooseRung({ src: src(1080, 50), content: 'sport' }).name, 'fsrcnnx8');
  assert.equal(chooseRung({ src: src(1080, 120), content: 'live' }).name, 'lanczos');
  assert.equal(chooseRung({ src: src(1080, 24), content: 'animation' }).name, 'a4kM');
  assert.equal(chooseRung({ src: src(1080, 24), hw: { lowPower: true } }).name, 'spline');
  const s = src(1080, 24);
  assert.equal(chooseRung({ src: s, content: 'live', learned: { [perfKey('live', s)]: 'lanczos' } }).name, 'lanczos');
});

test('stepDown walks the ladder and stops at the bottom', () => {
  assert.equal(stepDown('live', 'fsrcnnx16'), 'fsrcnnx8');
  assert.equal(stepDown('animation', 'a4kS'), 'lanczos');
  assert.equal(stepDown('live', 'spline'), null);
});

test('rungProps: shader list as an array, debanding for low resolutions', () => {
  const src = sourceInfo({ width: 1280, height: 720 });
  const p = rungProps(chooseRung({ src, content: 'animation' }), { shaderDir: '/s', src });
  assert.deepEqual(p['glsl-shaders'], ['/s/Anime4K_Clamp_Highlights.glsl', '/s/Anime4K_Restore_CNN_M.glsl', '/s/Anime4K_Upscale_CNN_x2_M.glsl']);
  assert.equal(p.deband, true);
  const uhd = sourceInfo({ width: 3840, height: 2160 });
  assert.deepEqual(rungProps(chooseRung({ src: uhd }), { shaderDir: '/s', src: uhd }), { scale: 'spline36', 'glsl-shaders': [], deband: false });
});

test('tooManyDrops: only steady playback counts', () => {
  const at = (t, drops, playing = true) => ({ t, drops, playing });
  assert.equal(tooManyDrops([at(0, 0), at(5000, 3), at(9000, 6)]), false);
  assert.equal(tooManyDrops([at(0, 0), at(5000, 5), at(9000, 12)]), true);
  assert.equal(tooManyDrops([at(0, 0, false), at(1000, 40, false), at(9000, 42)]), false, 'drops while buffering');
  assert.equal(tooManyDrops([at(0, 0), at(30000, 9), at(60000, 18)]), false, 'slow trickle');
});

test('Claude content reply parsing', () => {
  assert.equal(parseContentReply('{"content":"animation"}'), 'animation');
  assert.equal(parseContentReply('```json\n{"content": "sport"}\n```'), 'sport');
  assert.equal(parseContentReply('{"content":"cartoon"}'), null);
  assert.equal(parseContentReply('no idea'), null);
});

test('videoProps: AI mode leaves scaler, shaders and debanding to the player; others clear the shaders', () => {
  const ai = videoProps({ upscaling: 'ai', deband: true });
  assert.ok(!('scale' in ai) && !('glsl-shaders' in ai) && !('deband' in ai));
  assert.deepEqual(videoProps({ upscaling: 'high' })['glsl-shaders'], []);
});

test('every shader the ladders use is bundled', () => {
  for (const f of SHADER_FILES) assert.ok(fs.existsSync(path.join('resources', 'shaders', f)), f);
});
