#!/usr/bin/env bash
# Build Arch's kwin package with the upstream fix for KDE bug 529143 (KWin 6.8.3
# crashes at start on TVs that offer interlaced modes; fixed in 6.8.4).
# Runs in an archlinux container (.github/workflows/kwin-hotfix.yml) as root.
# Output: stb/kwin-hotfix/out/kwin-<ver>-<rel>.1-x86_64.pkg.tar.zst, built from
# the same PKGBUILD as Arch's package with only this patch added.
#
# The box installs it only while Arch's kwin is exactly $BASE (stb-update
# kwin_hotfix); the higher pkgrel (.1) means 6.8.4 from Arch replaces it normally.
set -euo pipefail
BASE=${KWIN_BASE:-6.8.3-3}
here=$(cd "$(dirname "$0")" && pwd)
out=$here/out
mkdir -p "$out"

pacman -Syu --noconfirm --needed base-devel git python >/dev/null
id builder >/dev/null 2>&1 || useradd -m builder
echo 'builder ALL=(ALL) NOPASSWD: /usr/bin/pacman' > /etc/sudoers.d/builder

work=/home/builder/kwin
rm -rf "$work"
sudo -u builder git clone -q https://gitlab.archlinux.org/archlinux/packaging/packages/kwin.git "$work"
cd "$work"
sudo -u builder git checkout -q "$BASE"
# shellcheck source=/dev/null
# shellcheck disable=SC2154
ver=$(. ./PKGBUILD && echo "$pkgver-$pkgrel")
[[ $ver == "$BASE" ]] || { echo "PKGBUILD is $ver, expected $BASE" >&2; exit 1; }

cp "$here/kde-bug-529143.patch" .
python3 - <<'PY'
import re
s = open('PKGBUILD').read()
s = re.sub(r'^pkgrel=(\S+)', lambda m: f'pkgrel={m.group(1)}.1', s, count=1, flags=re.M)
# Add the patch to the sources (no checksum needed for a local file we ship: SKIP).
s = re.sub(r'^(source=\()', r'\1kde-bug-529143.patch ', s, count=1, flags=re.M)
s = re.sub(r'^(b2sums=\()', r"\1'SKIP' ", s, count=1, flags=re.M) if 'b2sums=(' in s else s
s = re.sub(r'^(sha256sums=\()', r"\1'SKIP' ", s, count=1, flags=re.M) if 'sha256sums=(' in s else s
prep = 'prepare() {\n  patch -d $pkgname-$pkgver -p1 < kde-bug-529143.patch\n}\n'
if re.search(r'^prepare\(\)', s, flags=re.M):
    s = re.sub(r'^prepare\(\) \{\n', 'prepare() {\n  patch -d $pkgname-$pkgver -p1 < kde-bug-529143.patch\n', s, count=1, flags=re.M)
else:
    s = re.sub(r'^build\(\)', prep + '\nbuild()', s, count=1, flags=re.M)
open('PKGBUILD', 'w').write(s)
PY
grep -nE '^(pkgrel|source|prepare)|kde-bug' PKGBUILD
chown -R builder: "$work"
# --skippgpcheck: the tarball's signing key isn't in the container's keyring; the
# PKGBUILD's checksums still pin the exact tarball Arch built from.
sudo -u builder MAKEFLAGS="-j$(nproc)" makepkg -s --noconfirm --skippgpcheck --nocheck
cp ./*.pkg.tar.zst "$out/"
ls -l "$out"
