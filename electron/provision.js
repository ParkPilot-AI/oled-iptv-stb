// "Finish installing the update" (Settings → System): is there box work left for
// 'stb-update provision'? The same rule the helper uses: packages listed in the
// app's stb-system/packages.txt that aren't installed (pacman -T, no root needed),
// plus the Bluetooth service. Pure helpers tested in test/provision.test.mjs.

/** packages.txt → package names (comments and blank lines stripped). */
export function packagesFrom(text) {
  return String(text || '')
    .split('\n')
    .map((l) => l.replace(/#.*/, ''))
    .flatMap((l) => l.split(/\s+/))
    .filter(Boolean);
}

/** Short summary for the row, e.g. "Installs sof-firmware, kwin and 2 more". */
export function provisionSummary(missing) {
  const pk = missing.filter((m) => !m.endsWith('.service'));
  if (!pk.length) return missing.length ? 'Turns on Bluetooth for controllers' : '';
  const shown = pk.slice(0, 2).join(', ');
  return `Installs ${shown}${pk.length > 2 ? ` and ${pk.length - 2} more` : ''}`;
}
