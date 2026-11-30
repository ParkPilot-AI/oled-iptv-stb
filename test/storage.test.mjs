import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLsblk, insideRoots, buildListing, parseMediaName, isVideo, createStorage, driveName } from '../electron/storage.js';

const LSBLK = {
  blockdevices: [
    {
      name: 'nvme0n1',
      path: '/dev/nvme0n1',
      rm: false,
      hotplug: false,
      tran: 'nvme',
      type: 'disk',
      model: 'SSD 512GB',
      children: [
        { name: 'nvme0n1p1', path: '/dev/nvme0n1p1', fstype: 'vfat', mountpoints: ['/boot'], type: 'part' },
        { name: 'nvme0n1p2', path: '/dev/nvme0n1p2', fstype: 'ext4', mountpoints: ['/'], type: 'part' },
      ],
    },
    {
      name: 'sda',
      path: '/dev/sda',
      rm: true,
      hotplug: true,
      tran: 'usb',
      type: 'disk',
      model: 'Extreme SSD',
      size: 1000204886016,
      children: [{ name: 'sda1', path: '/dev/sda1', label: 'FILMS', fstype: 'exfat', size: 1000202788864, mountpoints: [null], type: 'part' }],
    },
    {
      name: 'sdb',
      path: '/dev/sdb',
      rm: false,
      hotplug: true,
      tran: 'usb',
      type: 'disk',
      model: 'Elements',
      fstype: 'ntfs',
      label: '',
      mountpoints: ['/run/media/tv/Elements'],
      size: 4e12,
    },
    { name: 'loop0', path: '/dev/loop0', type: 'loop', fstype: 'squashfs' },
  ],
};

test('lsblk: only external drives with a filesystem, never the box disk', () => {
  const d = parseLsblk(JSON.stringify(LSBLK));
  assert.deepEqual(
    d.map((x) => [x.dev, x.disk, x.label, x.fstype, x.mount]),
    [
      ['/dev/sda1', '/dev/sda', 'FILMS', 'exfat', null],
      ['/dev/sdb', '/dev/sdb', '', 'ntfs', '/run/media/tv/Elements'],
    ]
  );
  assert.equal(driveName(d[1]), 'Elements');
  assert.deepEqual(parseLsblk('nope'), []);
});

test('paths: only inside a mounted drive', () => {
  const roots = ['/run/media/tv/FILMS'];
  assert.equal(insideRoots('/run/media/tv/FILMS/Dune.mkv', roots), true);
  assert.equal(insideRoots('/run/media/tv/FILMS', roots), true);
  assert.equal(insideRoots('/run/media/tv/FILMS/../../../../etc/shadow', roots), false);
  assert.equal(insideRoots('/run/media/tv/FILMS2/x.mkv', roots), false);
  assert.equal(insideRoots('', roots), false);
});

test('folder listing: folders first, natural order, videos only, subtitles noticed', () => {
  const ent = (name, dir = false) => ({ name, isDirectory: () => dir });
  const list = buildListing(
    '/m',
    [
      ent('Episode 10.mkv'),
      ent('Episode 2.mkv'),
      ent('Episode 2.en.srt'),
      ent('Extras', true),
      ent('cover.jpg'),
      ent('.Trashes', true),
      ent('$RECYCLE.BIN', true),
    ],
    () => ({ size: 5, mtimeMs: 1 })
  );
  assert.deepEqual(
    list.map((x) => [x.name, x.type, x.subs || false]),
    [
      ['Extras', 'dir', false],
      ['Episode 2.mkv', 'video', true],
      ['Episode 10.mkv', 'video', false],
    ]
  );
  assert.equal(isVideo('A.M2TS'), true);
  assert.equal(isVideo('a.nfo'), false);
});

test('names: title, year, episode and quality from scene-style names', () => {
  assert.deepEqual(parseMediaName('Dune.Part.Two.2024.2160p.UHD.BluRay.x265.HDR.mkv'), {
    title: 'Dune Part Two',
    year: '2024',
    season: null,
    episode: null,
    quality: '4K HDR',
  });
  assert.deepEqual(parseMediaName('The.Bear.S02E04.Honeydew.1080p.WEB.mkv'), { title: 'The Bear', year: '', season: 2, episode: 4, quality: '1080p' });
  assert.deepEqual(parseMediaName('Blade Runner 2049 (2017).mkv'), { title: 'Blade Runner 2049', year: '2017', season: null, episode: null, quality: '' });
  assert.equal(parseMediaName('Home Movies').title, 'Home Movies');
});

test('storage: mounts new drives, reports them once, ejects with power-off', async () => {
  const calls = [];
  let mounted = false;
  const exec = async (cmd, args) => {
    calls.push(`${cmd} ${args.join(' ')}`);
    if (cmd === 'lsblk') {
      const j = structuredClone(LSBLK);
      j.blockdevices[1].children[0].mountpoints = [mounted ? '/run/media/tv/FILMS' : null];
      return { code: 0, stdout: JSON.stringify(j) };
    }
    if (args[0] === 'mount') mounted = true;
    if (args[0] === 'unmount') mounted = false;
    return { code: 0, stdout: '' };
  };
  const seen = [];
  const s = createStorage({ exec, platform: 'linux', onChange: (all, added) => seen.push(added.map((d) => d.label || d.model)) });
  await s.scan();
  assert.ok(calls.includes('udisksctl mount --no-user-interaction -b /dev/sda1'));
  await s.scan();
  assert.deepEqual(seen, [['Elements'], ['FILMS']]);
  assert.equal(s.allowed('/run/media/tv/FILMS/a.mkv'), true);
  await s.eject('/dev/sda1');
  assert.ok(calls.includes('udisksctl unmount --no-user-interaction -b /dev/sda1'));
  assert.ok(calls.includes('udisksctl power-off --no-user-interaction -b /dev/sda'));
  assert.equal(s.allowed('/run/media/tv/FILMS/a.mkv'), false);
});
