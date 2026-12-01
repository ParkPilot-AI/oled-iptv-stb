#!/usr/bin/env bash
# Upload the installer ISO to Cloudflare R2 (no 2 GiB limit, free downloads).
# Run by .github/workflows/build-iso.yml after the build; needs:
#   secrets  R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY
#   vars     R2_PUBLIC_URL (the bucket's public address, e.g. https://pub-….r2.dev
#            or a custom domain), R2_BUCKET (default onyx-tv)
# Usage: publish-r2.sh <release-tag>
# Writes url=<public ISO url> to $GITHUB_OUTPUT, or url= (empty) when R2 isn't set up,
# in which case the workflow falls back to attaching the ISO to the GitHub release.
#
# Bucket layout (installers/):
#   onyx-installer-<tag>.iso     each build (the newest KEEP are kept)
#   onyx-installer-latest.iso    copy of the newest — a link that never changes
#   latest.json                  { version, tag, file, url, latest_url, size, sha256, published }
set -euo pipefail

tag=${1:?usage: publish-r2.sh <release-tag>}
out=${GITHUB_OUTPUT:-/dev/stdout}
KEEP=${R2_KEEP:-2}
BUCKET=${R2_BUCKET:-onyx-tv}
PUBLIC=${R2_PUBLIC_URL:-}
PUBLIC=${PUBLIC%/}

if [[ -z ${R2_ACCOUNT_ID:-} || -z ${AWS_ACCESS_KEY_ID:-} || -z ${AWS_SECRET_ACCESS_KEY:-} || -z $PUBLIC ]]; then
  echo "R2 isn't configured (secrets R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY, variable R2_PUBLIC_URL): the ISO goes on the GitHub release."
  echo "url=" >> "$out"
  exit 0
fi

iso=$(ls stb/out/*.iso | head -n1)
name="onyx-installer-${tag#iso-}.iso"
export AWS_DEFAULT_REGION=auto
# R2 doesn't support the newer default checksum headers of the AWS CLI on every operation.
export AWS_REQUEST_CHECKSUM_CALCULATION=when_required AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
s3() { aws s3 --endpoint-url "https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com" "$@"; }

echo "Uploading $(basename "$iso") ($(( $(stat -c %s "$iso") / 1048576 )) MiB) as installers/$name"
s3 cp "$iso" "s3://$BUCKET/installers/$name" --only-show-errors --content-type application/x-iso9660-image
# Server-side copy. --copy-props none: for large (multipart) copies the CLI otherwise
# asks for the object's tags, which R2 doesn't implement (GetObjectTagging).
s3 cp "s3://$BUCKET/installers/$name" "s3://$BUCKET/installers/onyx-installer-latest.iso" --only-show-errors \
  --copy-props none --content-type application/x-iso9660-image ||
  echo "::warning::Couldn't update onyx-installer-latest.iso; the dated installer and latest.json are fine."

jq -n \
  --arg version "$(cat stb/out/app-version.txt 2>/dev/null || echo "$tag")" \
  --arg tag "$tag" --arg file "$name" \
  --arg url "$PUBLIC/installers/$name" --arg latest "$PUBLIC/installers/onyx-installer-latest.iso" \
  --argjson size "$(stat -c %s "$iso")" --arg sha "$(sha256sum "$iso" | cut -d' ' -f1)" \
  --arg date "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  '{version: $version, tag: $tag, file: $file, url: $url, latest_url: $latest, size: $size, sha256: $sha, published: $date}' > /tmp/latest.json
s3 cp /tmp/latest.json "s3://$BUCKET/installers/latest.json" --only-show-errors \
  --content-type application/json --cache-control "no-cache, max-age=0"
cat /tmp/latest.json

# Keep the newest $KEEP dated installers (names sort by date), plus the latest copy.
s3 ls "s3://$BUCKET/installers/" | awk '{print $4}' | grep -E '^onyx-installer-[0-9]{8}-[0-9]{4}\.iso$' | sort -r | tail -n +$((KEEP + 1)) |
  while read -r old; do
    echo "Removing old installer $old"
    s3 rm "s3://$BUCKET/installers/$old" --only-show-errors
  done

# The public address must actually serve it (bucket public access on).
code=$(curl -s -o /dev/null -w '%{http_code}' -I "$PUBLIC/installers/$name" || true)
[[ $code == 200 ]] || echo "::warning::$PUBLIC/installers/$name answered HTTP $code — check the bucket's public access / R2_PUBLIC_URL."

echo "url=$PUBLIC/installers/$name" >> "$out"
