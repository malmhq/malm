/** The API host without its first label, e.g. `api.example.com` gives `example.com`. */
export const parentDomain = (baseUrl: string) =>
  new URL(baseUrl).hostname.split('.').slice(1).join('.');

type WebAppConfig = {
  WEB_APP_ORIGIN?: string | undefined;
  WEB_APP_PREVIEW_DOMAIN?: string | undefined;
  BETTER_AUTH_URL: string;
};
type IssueContext = {
  addIssue: (issue: { code: 'custom'; path: string[]; message: string }) => void;
};

/** Refuse a web app origin that is not a same-site subdomain of the API's parent domain. */
export const checkWebAppOrigin = (config: WebAppConfig, context: IssueContext) => {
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

/** Refuse a preview domain without a web app, or one outside the API's parent domain. */
export const checkWebAppPreviewDomain = (config: WebAppConfig, context: IssueContext) => {
  const domain = config.WEB_APP_PREVIEW_DOMAIN;
  if (domain === undefined) {
    return;
  }
  const parent = parentDomain(config.BETTER_AUTH_URL);
  const isHostName = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u.test(domain);
  if (!config.WEB_APP_ORIGIN || !isHostName || !domain.endsWith(`.${parent}`)) {
    context.addIssue({
      code: 'custom',
      path: ['WEB_APP_PREVIEW_DOMAIN'],
      message: `WEB_APP_PREVIEW_DOMAIN needs WEB_APP_ORIGIN and must be a host name under the API's parent domain (${parent || 'none'}), for example preview.example.com.`,
    });
  }
};
