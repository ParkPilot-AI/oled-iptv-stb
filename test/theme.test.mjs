import test from 'node:test';
import assert from 'node:assert/strict';
import { THEMES, DEFAULT_THEME } from '../src/lib/theme.js';

const HEX = /^#[0-9A-F]{6}$/i;
// Relative luminance (WCAG) of a #RRGGBB colour.
function lum(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const contrast = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

test('every theme is complete and its focus text is readable', () => {
  assert.ok(THEMES[DEFAULT_THEME]);
  for (const [id, t] of Object.entries(THEMES)) {
    for (const k of ['name', 'accent', 'fill', 'badge', 'ink']) assert.ok(t[k], `${id}.${k}`);
    assert.match(t.accent, HEX, id);
    assert.ok(contrast(t.accent, t.ink) >= 3, `${id}: ink on accent contrast ${contrast(t.accent, t.ink).toFixed(2)}`);
  }
});

test('accents are flat: no glow, outline or background wash in any theme', () => {
  const bold = Object.values(THEMES).filter((t) => t.bold);
  assert.ok(bold.length >= 5);
  for (const [id, t] of Object.entries(THEMES)) {
    assert.ok(!('glow' in t) && !('wash' in t), id);
    assert.match(t.badge, HEX, id);
  }
});

test('the stylesheet has no accent glows or focus outlines', async () => {
  const fs = await import('node:fs');
  const css = fs.readFileSync('src/styles/global.css', 'utf8') + fs.readFileSync('src/osd/osd.css', 'utf8');
  assert.doesNotMatch(css, /accent-glow|--ring\b|var\(--ring\)|bg-wash/);
  // No accent-coloured box-shadows (rings/outlines) anywhere.
  assert.doesNotMatch(css, /box-shadow:[^;]*var\(--accent\)/);
});
