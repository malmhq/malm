const DEFAULT_TARGET = '/evaluations';
const PLACEHOLDER_ORIGIN = 'http://same-origin.invalid';

/** A `redirect` search param is followed only when it is a path on this origin. */
export const redirectTarget = (raw: string | undefined) => {
  if (raw === undefined || !raw.startsWith('/')) {
    return DEFAULT_TARGET;
  }
  // The URL parser applies the browser's own rules, so `//host` and `/\host` resolve off-origin.
  const url = new URL(raw, PLACEHOLDER_ORIGIN);
  if (url.origin !== PLACEHOLDER_ORIGIN) {
    return DEFAULT_TARGET;
  }
  return `${url.pathname}${url.search}${url.hash}`;
};

/** A report is served by the API, so it needs a full page load, not an in-app navigation. */
export const followTarget = (target: string, push: (path: string) => void) => {
  if (target.startsWith('/v1/')) {
    window.location.assign(target);
    return;
  }
  push(target);
};
