const DEFAULT_TARGET = '/evaluations';
const PLACEHOLDER_ORIGIN = 'http://same-origin.invalid';

/**
 * A `redirect` search param is followed only when it is a path on this origin, or a full URL
 * under `/v1/` on exactly the API address the app uses (a report link when the app is hosted
 * apart from the API).
 */
export const redirectTarget = (raw: string | undefined, apiAddress: string) => {
  if (raw === undefined) {
    return DEFAULT_TARGET;
  }
  if (!raw.startsWith('/')) {
    const url = URL.canParse(raw) ? new URL(raw) : undefined;
    return url?.origin === new URL(apiAddress).origin && url.pathname.startsWith('/v1/')
      ? url.href
      : DEFAULT_TARGET;
  }
  // The URL parser applies the browser's own rules, so `//host` and `/\host` resolve off-origin.
  const url = new URL(raw, PLACEHOLDER_ORIGIN);
  // `/.//host` stays on this origin here, but its path `//host` leaves it when followed.
  if (url.origin !== PLACEHOLDER_ORIGIN || url.pathname.startsWith('//')) {
    return DEFAULT_TARGET;
  }
  return `${url.pathname}${url.search}${url.hash}`;
};

/** A report is served by the API, so it needs a full page load, not an in-app navigation. */
export const followTarget = (target: string, push: (path: string) => void) => {
  if (target.startsWith('/v1/') || !target.startsWith('/')) {
    window.location.assign(target);
    return;
  }
  push(target);
};
