// What box ONYX is running on, and whether it's a low-power one (Intel N100/N150/
// N200/N305, Celeron, Pentium Silver, Atom; the Minisforum AI X1 Pro's Ryzen AI 9 isn't). On those, a few
// heavy effects are turned down so 4K playback and the menus stay smooth:
//   • mpv: "High" upscaling (ewa_lanczossharp) uses Standard (spline36) instead;
//   • the menus drop backdrop blur (see html.lite in global.css).
// classifyHardware is pure (tested in test/hardware.test.mjs).
import fs from 'node:fs';

const LOW_POWER_CPU = /\b(?:Intel\(R\)\s+)?(?:N\d{2,3}\b|N\d{4}\b|Celeron|Pentium\(R\)\s+Silver|Pentium\s+Silver|Atom|Core\(TM\)\s+i3-N\d{3})/i;

// DMI vendor strings that aren't the brand on the box.
const VENDOR_NAMES = { AZW: 'Beelink', 'SHENZHEN AZW TECHNOLOGY CO., LTD.': 'Beelink' };

/** cpuinfo: /proc/cpuinfo text; product/vendor: DMI strings; memKb: MemTotal. */
export function classifyHardware({ cpuinfo = '', product = '', vendor = '', memKb = 0 } = {}) {
  const cpu = (/^model name\s*:\s*(.+)$/m.exec(cpuinfo)?.[1] || '').replace(/\s+/g, ' ').trim();
  const threads = (cpuinfo.match(/^processor\s*:/gm) || []).length;
  const lowPower = LOW_POWER_CPU.test(cpu);
  const clean = (s) =>
    String(s || '')
      .trim()
      .replace(/\s+/g, ' ');
  const v = VENDOR_NAMES[clean(vendor).toUpperCase()] || clean(vendor);
  const p = clean(product);
  const junk = /^(?:to be filled|default string|system product name|not applicable|o\.e\.m\.?)/i;
  const model = p && !junk.test(p) ? (v && !junk.test(v) && !p.toLowerCase().startsWith(v.toLowerCase()) ? `${v} ${p}` : p) : '';
  const shortCpu = cpu
    .replace(/\(R\)|\(TM\)|CPU|Processor/gi, '')
    .replace(/@.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    model,
    cpu: shortCpu,
    threads,
    memGb: memKb ? Math.round(memKb / 1048576) : 0,
    lowPower,
  };
}

let cached = null;
/** The box's hardware (read once). Never throws. */
export function readHardware() {
  if (cached) return cached;
  const read = (f) => {
    try {
      return fs.readFileSync(f, 'utf8');
    } catch {
      return '';
    }
  };
  const memKb = Number(/MemTotal:\s*(\d+)/.exec(read('/proc/meminfo'))?.[1] || 0);
  cached = classifyHardware({
    cpuinfo: read('/proc/cpuinfo'),
    product: read('/sys/class/dmi/id/product_name'),
    vendor: read('/sys/class/dmi/id/sys_vendor'),
    memKb,
  });
  if (process.env.ONYX_LOW_POWER === '1') cached.lowPower = true; // testing on a fast PC
  return cached;
}
