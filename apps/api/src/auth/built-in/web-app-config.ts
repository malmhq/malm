/** The API host without its first label, e.g. `api.example.com` gives `example.com`. */
export const parentDomain = (baseUrl: string) =>
  new URL(baseUrl).hostname.split('.').slice(1).join('.');

type WebAppConfig = {
  WEB_APP_ORIGIN?: string | undefined;
  WEB_APP_PREVIEW_DOMAIN?: string | undefined;
  BETTER_AUTH_URL: string;
};
type ValidationContext = {
  addIssue: (issue: { code: 'custom'; path: string[]; message: string }) => void;
};

const webAppOriginProblem = (origin: string, parent: string) => {
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.origin !== origin) {
    return 'WEB_APP_ORIGIN must be an https origin with no path, for example https://app.example.com.';
  }
  if (!parent.includes('.') || !url.hostname.endsWith(`.${parent}`)) {
    return `WEB_APP_ORIGIN must be a subdomain of the API's parent domain (${parent || 'none'}); BETTER_AUTH_URL must be a subdomain too.`;
  }
  return undefined;
};

/** Refuse a web app origin that is not a same-site subdomain of the API's parent domain. */
export const checkWebAppOrigin = (config: WebAppConfig, context: ValidationContext) => {
  if (config.WEB_APP_ORIGIN === undefined) {
    return;
  }
  const message = webAppOriginProblem(config.WEB_APP_ORIGIN, parentDomain(config.BETTER_AUTH_URL));
  if (message) {
    context.addIssue({ code: 'custom', path: ['WEB_APP_ORIGIN'], message });
  }
};

/** Refuse a preview domain without a web app, or one outside the API's parent domain. */
export const checkWebAppPreviewDomain = (config: WebAppConfig, context: ValidationContext) => {
  const domain = config.WEB_APP_PREVIEW_DOMAIN;
  if (domain === undefined) {
    return;
  }
  const parent = parentDomain(config.BETTER_AUTH_URL);
  if (!config.WEB_APP_ORIGIN || !domain.endsWith(`.${parent}`)) {
    context.addIssue({
      code: 'custom',
      path: ['WEB_APP_PREVIEW_DOMAIN'],
      message: `WEB_APP_PREVIEW_DOMAIN needs WEB_APP_ORIGIN and must be under the API's parent domain (${parent || 'none'}), for example preview.example.com.`,
    });
  }
};
