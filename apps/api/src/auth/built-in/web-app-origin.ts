/** The API host without its first label, e.g. `api.example.com` gives `example.com`. */
export const parentDomain = (baseUrl: string) =>
  new URL(baseUrl).hostname.split('.').slice(1).join('.');

/** Refuse a web app origin that is not a same-site subdomain of the API's parent domain. */
export const checkWebAppOrigin = (
  config: { WEB_APP_ORIGIN?: string | undefined; BETTER_AUTH_URL: string },
  context: { addIssue: (issue: { code: 'custom'; path: string[]; message: string }) => void },
) => {
  if (config.WEB_APP_ORIGIN === undefined) {
    return;
  }
  const url = new URL(config.WEB_APP_ORIGIN);
  const parent = parentDomain(config.BETTER_AUTH_URL);
  const message =
    url.protocol !== 'https:' || url.origin !== config.WEB_APP_ORIGIN
      ? 'WEB_APP_ORIGIN must be an https origin with no path, for example https://app.example.com.'
      : !parent.includes('.') || !url.hostname.endsWith(`.${parent}`)
        ? `WEB_APP_ORIGIN must be a subdomain of the API's parent domain (${parent || 'none'}); BETTER_AUTH_URL must be a subdomain too.`
        : undefined;
  if (message) {
    context.addIssue({ code: 'custom', path: ['WEB_APP_ORIGIN'], message });
  }
};
