// USB drives and other external storage: find them, mount them (udisks2 on the box,
// so the kiosk user can without a password — see stb-files/50-onyx-udisks.rules),
// browse their folders and hand video files to mpv, which plays local 4K HDR the
// same way as streams. Pure helpers are unit-tested (test/storage.test.mjs).
import fs from 'node:fs';
import path from 'node:path';

export const VIDEO_EXT = new Set(['mkv', 'mp4', 'm4v', 'mov', 'avi', 'ts', 'm2ts', 'mts', 'webm', 'wmv', 'mpg', 'mpeg', 'vob', 'flv', 'iso', 'ogv', '3gp']);
const SUB_EXT = new Set(['srt', 'ass', 'ssa', 'sub', 'vtt', 'sup', 'idx']);
const FS_OK = new Set(['vfat', 'exfat', 'ntfs', 'ntfs3', 'ext2', 'ext3', 'ext4', 'btrfs', 'xfs', 'hfsplus', 'f2fs', 'udf', 'iso9660']);

const extOf = (name) => (/\.([a-z0-9]+)$/i.exec(name)?.[1] || '').toLowerCase();
export const isVideo = (name) => VIDEO_EXT.has(extOf(name));

/**
 * `lsblk -J -b -o NAME,PATH,LABEL,SIZE,FSTYPE,MOUNTPOINTS,RM,HOTPLUG,TRAN,MODEL,TYPE` →
 * external partitions with a filesystem: [{ dev, label, size, fstype, mount, model }].
 * The box's own disk (not removable/hot-pluggable, not USB) is never listed.
 */
export function parseLsblk(json) {
  let data;
  try {
    data = typeof json === 'string' ? JSON.parse(json) : json;
  } catch {
    return [];
  }
  const out = [];
  const walk = (node, parent) => {
    const external = node.rm === true || node.rm === '1' || node.hotplug === true || node.hotplug === '1' || node.tran === 'usb' || parent?.external;
    const ctx = { external, model: node.model || parent?.model || '' };
    if (external && node.fstype && FS_OK.has(String(node.fstype).toLowerCase()) && node.type !== 'loop') {
      const mounts = (node.mountpoints || [node.mountpoint]).filter(Boolean);
      out.push({
        dev: node.path || `/dev/${node.name}`,
        disk: parent?.path || node.path || `/dev/${node.name}`,
        label: node.label || '',
        size: Number(node.size) || 0,
        fstype: String(node.fstype).toLowerCase(),
        mount: mounts[0] || null,
        model: (ctx.model || '').trim(),
      });
    }
    for (const c of node.children || []) walk(c, { ...ctx, path: node.path || `/dev/${node.name}` });
  };
  for (const d of data?.blockdevices || []) walk(d, null);
  // The live installer stick and anything mounted as part of the system stay out.
  return out.filter((d) => !d.mount || !/^\/(boot|$|usr|var|home)(\/|$)/.test(d.mount));
}

/** Friendly drive name: label, else model, else "USB drive". */
export const driveName = (d) => d.label || d.model || 'USB drive';

/** Is `p` inside one of the mounted drives? (Only those paths may be listed or played.) */
export function insideRoots(p, roots) {
  if (typeof p !== 'string' || !p) return false;
  const r = path.resolve(p);
  return roots.some((root) => root && (r === root || r.startsWith(root.endsWith(path.sep) ? root : root + path.sep)));
}

/** Natural sort: "Episode 2" before "Episode 10". */
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Folder listing → [{ name, path, type: 'dir' | 'video', size, mtime, subs }], folders first. */
export function buildListing(dir, dirents, stat = () => null) {
  const names = new Set(dirents.map((d) => d.name));
  const out = [];
  for (const d of dirents) {
    if (d.name.startsWith('.') || d.name === 'System Volume Information' || d.name === '$RECYCLE.BIN') continue;
    const p = path.join(dir, d.name);
    if (d.isDirectory()) out.push({ name: d.name, path: p, type: 'dir', meta: parseMediaName(d.name) });
    else if (isVideo(d.name)) {
      const st = stat(p);
      const stem = d.name.replace(/\.[^.]+$/, '');
      const subs = [...names].some((n) => n !== d.name && n.startsWith(stem) && SUB_EXT.has(extOf(n)));
      out.push({ name: d.name, path: p, type: 'video', size: st?.size || 0, mtime: st?.mtimeMs || 0, subs, meta: parseMediaName(d.name) });
    }
  }
  return out.sort((a, b) => (a.type === b.type ? collator.compare(a.name, b.name) : a.type === 'dir' ? -1 : 1));
}

/**
 * Title, year, episode and quality from a file or folder name, e.g.
 * "Dune.Part.Two.2024.2160p.UHD.BluRay.x265.HDR.mkv" → { title: 'Dune Part Two', year: '2024', quality: '4K HDR' }
 * "The.Bear.S02E04.Honeydew.1080p.mkv" → { title: 'The Bear', season: 2, episode: 4, quality: '1080p' }
 */
export function parseMediaName(name) {
  const base = String(name || '')
    .replace(/\.[a-z0-9]{2,4}$/i, '')
    .replace(/[._]+/g, ' ')
    .trim();
  const ep = /\b[Ss](\d{1,2})[ ._-]?[Ee](\d{1,3})\b|\b(\d{1,2})x(\d{2,3})\b/.exec(base);
  // The last year-like number is the year ("Blade Runner 2049 (2017)").
  const years = [...base.matchAll(/(?:^|[\s([])((?:19|20)\d{2})(?=$|[\s)\]])/g)].filter((m) => m.index > 0);
  const year = years.at(-1) || null;
  if (year) year.index += year[0].length - year[1].length;
  const tech =
    /\b(2160p|1080p|720p|480p|4k|uhd|bluray|blu ray|bdrip|brrip|web ?dl|webrip|web|hdtv|dvdrip|remux|x26[45]|h ?26[45]|hevc|hdr10\+?|hdr|dv|dolby vision|10bit|atmos|ddp?5 1|aac|proper|repack|extended|imax)\b/i.exec(
      base
    );
  let cut = base.length;
  for (const m of [ep, year, tech]) if (m && m.index < cut && m.index > 0) cut = m.index;
  const title = base
    .slice(0, cut)
    .replace(/[([{-]+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  const q = /\b(2160p|4k|uhd)\b/i.test(base) ? '4K' : /\b1080p\b/i.test(base) ? '1080p' : /\b720p\b/i.test(base) ? '720p' : '';
  const hdr = /\b(hdr10\+?|hdr|dv|dolby vision)\b/i.test(base);
  return {
    title: title || base,
    year: year ? year[1] : '',
    season: ep ? Number(ep[1] || ep[3]) : null,
    episode: ep ? Number(ep[2] || ep[4]) : null,
    quality: [q, hdr ? 'HDR' : ''].filter(Boolean).join(' '),
  };
}

/**
 * createStorage({ exec, onChange }): watches for drives (every few seconds while
 * running), mounts new ones, lists folders, ejects.
 */
export function createStorage({ exec, onChange = () => {}, platform = process.platform, intervalMs = 4000 }) {
  let drives = [];
  let timer = null;
  const mounting = new Set();
  const sig = (list) => list.map((d) => `${d.dev}=${d.mount || ''}`).join('|');

  async function scanLinux() {
    const r = await exec('lsblk', ['-J', '-b', '-o', 'NAME,PATH,LABEL,SIZE,FSTYPE,MOUNTPOINTS,RM,HOTPLUG,TRAN,MODEL,TYPE']).catch(() => null);
    if (r?.code !== 0) return drives;
    const list = parseLsblk(r.stdout);
    // Mount what isn't mounted yet (udisks2: /run/media/<user>/<label>).
    for (const d of list.filter((x) => !x.mount && !mounting.has(x.dev))) {
      mounting.add(d.dev);
      exec('udisksctl', ['mount', '--no-user-interaction', '-b', d.dev])
        .catch(() => null)
        .finally(() => setTimeout(() => mounting.delete(d.dev), 30000));
    }
    return list;
  }

  function scanOther() {
    // Windows: drive letters after C:. macOS: /Volumes.
    if (platform === 'win32') {
      const list = [];
      for (const L of 'DEFGHIJKLMNOPQRSTUVWXYZ') {
        const root = `${L}:\\`;
        try {
          if (fs.existsSync(root)) list.push({ dev: root, disk: root, label: `${L}:`, size: 0, fstype: '', mount: root, model: '' });
        } catch {}
      }
      return list;
    }
    if (platform === 'darwin') {
      try {
        return fs
          .readdirSync('/Volumes')
          .filter((n) => n !== 'Macintosh HD')
          .map((n) => ({ dev: `/Volumes/${n}`, disk: `/Volumes/${n}`, label: n, size: 0, fstype: '', mount: `/Volumes/${n}`, model: '' }));
      } catch {
        return [];
      }
    }
    return [];
  }

  async function scan() {
    const list = platform === 'linux' ? await scanLinux() : scanOther();
    if (sig(list) !== sig(drives)) {
      const before = new Set(drives.filter((d) => d.mount).map((d) => d.dev));
      drives = list;
      onChange(
        drives,
        drives.filter((d) => d.mount && !before.has(d.dev))
      );
    }
    return drives;
  }

  const roots = () => drives.filter((d) => d.mount).map((d) => d.mount);

  return {
    start() {
      if (!timer) {
        scan();
        timer = setInterval(scan, intervalMs);
      }
    },
    stop() {
      clearInterval(timer);
      timer = null;
    },
    scan,
    drives: () => drives,
    roots,
    allowed: (p) => insideRoots(p, roots()),
    async list(dir) {
      if (!insideRoots(dir, roots())) throw new Error('That folder isn’t on a connected drive');
      const dirents = await fs.promises.readdir(dir, { withFileTypes: true });
      return buildListing(dir, dirents, (p) => {
        try {
          return fs.statSync(p);
        } catch {
          return null;
        }
      });
    },
    async eject(dev) {
      const d = drives.find((x) => x.dev === dev);
      if (!d) throw new Error('Drive not found');
      if (platform !== 'linux') throw new Error('Eject the drive from the computer');
      const u = await exec('udisksctl', ['unmount', '--no-user-interaction', '-b', d.dev]).catch(() => null);
      if (u?.code !== 0) throw new Error('The drive is busy — stop playback and try again');
      // Other partitions of the same drive, then power it off so it can be pulled out.
      for (const o of drives.filter((x) => x.disk === d.disk && x.dev !== d.dev && x.mount))
        await exec('udisksctl', ['unmount', '--no-user-interaction', '-b', o.dev]).catch(() => null);
      await exec('udisksctl', ['power-off', '--no-user-interaction', '-b', d.disk]).catch(() => null);
      await scan();
      return true;
    },
  };
}
