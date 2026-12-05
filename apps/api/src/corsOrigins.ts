/**
 * Turn the CORS_ORIGIN setting into the exact list of allowed origins.
 *
 * Browsers send `Origin: https://app.vercel.app` (scheme + host + port, no path, no trailing slash)
 * and the CORS plugin compares it character by character. So a value pasted with a trailing slash
 * or a path would silently never match; we strip a trailing slash and refuse anything else that is
 * not a bare origin, so a typo fails the deploy instead of failing every request in the browser.
 */
export function parseCorsOrigins(raw: string): string[] {
  const list = raw
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  if (list.length === 0) throw new Error('CORS_ORIGIN is empty. Set it to your web app origin, e.g. https://your-app.vercel.app');
  for (const o of list) {
    let url: URL;
    try {
      url = new URL(o);
    } catch {
      throw new Error(`CORS_ORIGIN entry "${o}" is not a URL. Use e.g. https://your-app.vercel.app`);
    }
    if (url.origin !== o) {
      throw new Error(`CORS_ORIGIN entry "${o}" must be a bare origin (scheme://host[:port], no path). Did you mean "${url.origin}"?`);
    }
  }
  return list;
}
