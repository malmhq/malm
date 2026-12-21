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
