// Where to fetch an image from, in order. Channel logos come from GitHub's raw file
// host (tv-logo/tv-logos), which rate-limits busy clients (HTTP 429) and is slow from
// some countries; the same files are on jsDelivr's CDN. android/…/WebHost.kt Images
// has the same rule (keep in step).

const RAW = /^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/;

/** [url, …mirrors]: the original first, then CDN copies of GitHub raw files. */
export function imageSources(url) {
  const m = RAW.exec(String(url || ''));
  if (!m) return [url];
  const [, owner, repo, ref, file] = m;
  return [url, `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${ref}/${file}`];
}

/** A cached copy older than this is still served, and refreshed in the background. */
export const STALE_AFTER_MS = 30 * 24 * 3600e3;

/** A failed image isn't asked for again for this long (logos that don't exist stay missing). */
export const FAILED_RETRY_MS = 6 * 3600e3;
