import { z } from 'zod';
import { sandboxProviderSchema } from '@malm/contracts';
import { cliVersionSchema } from './cli-version.schema.ts';
import { blankIsUnset, databasePoolSize } from './env.schema.ts';
import { checkWebAppOrigin, checkWebAppPreviewDomain } from './auth/built-in/web-app-config.ts';
import { checkSmtp, smtpShape } from './auth/built-in/mail.schema.ts';
import { checkClaudeClient, claudeClientShape } from './secrets/claude-client.schema.ts';
// RFC 8252 loopback hosts; `URL.hostname` keeps the brackets on IPv6.
const isLoopbackHost = (hostname: string): boolean =>
  ['127.0.0.1', '[::1]', 'localhost'].includes(hostname);

export const apiConfigShape = z.object({
  DATABASE_URL: z.url(),
  DATABASE_POOL_SIZE: databasePoolSize,
  SECRET_OAUTH_REDIRECT_URI: z
    .url()
    .refine((value) => {
      const url = new URL(value);
      return (
        (url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHost(url.hostname))) &&
        url.pathname === '/v1/secrets/oauth/callback' &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash
      );
    })
    .optional(),
  SECRET_KEYS_FILE: z.string().min(1).optional(),
  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().default('us-east-1'),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_BUCKET: z.string().default('malm-local-evidence'),
  S3_PUBLICATION_BUCKET: z.string().min(1).default('malm-publications'),
  AUTH_DATABASE_URL: z.url(),
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.url(),
  /** Optional Google and GitHub sign-in; each client ID and secret are set together or not at all. */
  GOOGLE_CLIENT_ID: blankIsUnset(z.string().min(1)),
  GOOGLE_CLIENT_SECRET: blankIsUnset(z.string().min(1)),
  GITHUB_CLIENT_ID: blankIsUnset(z.string().min(1)),
  GITHUB_CLIENT_SECRET: blankIsUnset(z.string().min(1)),
  /** Optional https origin of a web app on a subdomain of the API's parent domain; unset keeps the API CLI-only. */
  WEB_APP_ORIGIN: blankIsUnset(z.url()),
  /** Optional: also trust web app previews at `https://<name>.<this domain>`. They act with the visitor's session. */
  WEB_APP_PREVIEW_DOMAIN: blankIsUnset(z.hostname().lowercase()),
  /** Optional outgoing mail for invitations and password resets; set every SMTP setting or none. */
  ...smtpShape,
  MIN_CLI_VERSION: blankIsUnset(cliVersionSchema),
  /** Optional Claude plan sign-in; set every CLAUDE_PLAN_ setting or none. */
  ...claudeClientShape,
  /** Comma-separated sandbox providers this server does not offer; empty offers all. */
  REFUSED_SANDBOX_PROVIDERS: z.preprocess(
    (value) =>
      typeof value === 'string'
        ? value
            .split(',')
            .map((name) => name.trim())
            .filter(Boolean)
        : value,
    z.array(sandboxProviderSchema).default([]),
  ),
  /** `1` only from `malm server up`, on a server no other machine can reach. */
  LOCAL_SIGN_IN: z.enum(['0', '1']).default('0'),
  /** Comma-separated IPs or CIDR ranges of your own reverse proxy; its X-Forwarded-For is trusted. */
  TRUSTED_PROXY: z.preprocess(
    (value) =>
      typeof value === 'string'
        ? value
            .split(',')
            .map((entry) => entry.trim())
            .filter(Boolean)
        : value,
    z.array(z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()])).default([]),
  ),
  /** Cloud only: `1` shows the Billing tab in the web app, unless a flag service says otherwise. */
  BILLING_TAB: z.enum(['0', '1']).default('0'),
  /** Optional flag service that speaks OFREP, and its bearer token. */
  OFREP_ENDPOINT: blankIsUnset(z.url({ protocol: /^https?$/u })),
  OFREP_TOKEN: blankIsUnset(z.string().min(1)),
  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3100),
  API_PRIVATE_HOST: z.string().default('127.0.0.1'),
  API_PRIVATE_PORT: z.coerce.number().int().min(1).max(65535).default(3101),
  /** Local-only: accept a loopback http OAuth redirect. */
  LOCAL_PLAN_SECRETS: z.enum(['0', '1']).default('0'),
});

/** Loopback http is for the local server only: `malm server up` always sets LOCAL_PLAN_SECRETS=1. */
export const apiConfigSchema = apiConfigShape.superRefine((config, context) => {
  const redirect = config.SECRET_OAUTH_REDIRECT_URI;
  if (redirect?.startsWith('http:') && config.LOCAL_PLAN_SECRETS !== '1') {
    context.addIssue({
      code: 'custom',
      path: ['SECRET_OAUTH_REDIRECT_URI'],
      message: 'SECRET_OAUTH_REDIRECT_URI may use http only on the local server.',
    });
  }
  checkSmtp(config, context);
  checkClaudeClient(config, context);
  checkWebAppOrigin(config, context);
  checkWebAppPreviewDomain(config, context);
  for (const provider of ['GOOGLE', 'GITHUB'] as const) {
    const id = config[`${provider}_CLIENT_ID`];
    const secret = config[`${provider}_CLIENT_SECRET`];
    if ((id === undefined) !== (secret === undefined)) {
      context.addIssue({
        code: 'custom',
        path: [`${provider}_CLIENT_${id === undefined ? 'ID' : 'SECRET'}`],
        message: `Set ${provider}_CLIENT_ID and ${provider}_CLIENT_SECRET together.`,
      });
    }
  }
});

export const runtimeRoleSchema = z.object({
  owns_no_tables: z.boolean(),
  unprotected_tables: z.array(z.string()),
  malm_tables: z.number().int(),
  auth_grant_offenders: z.array(z.string()),
});
export const migrationRowSchema = z.object({ version: z.string(), sha256: z.string() });

export const migrationJournalSchema = z.object({
  entries: z
    .array(
      z.object({ idx: z.number().int().nonnegative(), tag: z.string().regex(/^\d{3,}_[a-z_]+$/u) }),
    )
    .min(1),
});
