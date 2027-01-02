import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { InvariantError } from '@malm/contracts';
import { openDatabase } from './database/client.ts';
import { apiConfigSchema } from './config.schema.ts';
import { errorCode } from '@malm/os-compat';
import { createBuiltInAuth } from './auth/built-in/index.ts';
import { apiMailer } from './auth/built-in/invitation-mail.ts';
import { mailSettings } from './auth/built-in/mail.schema.ts';
import { socialProviderNames } from './auth/built-in/social.ts';
import { reportBrowserAccess } from './auth/built-in/browser-session.ts';
import { apiLogger, apiLoggerOptions } from './observability/logger.ts';
import { flagClient, remoteFlag } from './flags/remote-flag.ts';
import { createTelemetry } from './observability/telemetry.ts';
import { buildServers } from './server.ts';
import { createObjectStore } from '@malm/object-storage';
import { loadSecretCipher } from './secrets/encryption.ts';
import { claudeClientSettings } from './secrets/claude-client.schema.ts';
const config = apiConfigSchema.parse(process.env);
// The image holds the built web app next to dist/; a source run without a build has none.
const webAppDirectory = resolve(import.meta.dirname, '../web');
const pool = openDatabase(config.DATABASE_URL, {
  poolSize: config.DATABASE_POOL_SIZE,
  service: 'api',
});
const social = {
  ...(config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET
    ? { google: { clientId: config.GOOGLE_CLIENT_ID, clientSecret: config.GOOGLE_CLIENT_SECRET } }
    : {}),
  ...(config.GITHUB_CLIENT_ID && config.GITHUB_CLIENT_SECRET
    ? { github: { clientId: config.GITHUB_CLIENT_ID, clientSecret: config.GITHUB_CLIENT_SECRET } }
    : {}),
};
const socialProviders = socialProviderNames(social);
const smtp = mailSettings(config);
const builtInAuth = await createBuiltInAuth({
  databaseUrl: config.AUTH_DATABASE_URL,
  databasePoolSize: config.DATABASE_POOL_SIZE,
  secret: config.BETTER_AUTH_SECRET,
  baseUrl: config.BETTER_AUTH_URL,
  ...(config.WEB_APP_ORIGIN ? { webAppOrigin: config.WEB_APP_ORIGIN } : {}),
  webAppPreviewDomain: config.WEB_APP_PREVIEW_DOMAIN,
  // Never on Malm Cloud, which is the one deployment with a Billing tab.
  localSignIn: config.LOCAL_SIGN_IN === '1' && config.BILLING_TAB !== '1',
  social,
  ...(smtp ? { mail: apiMailer(smtp) } : {}),
});
const browserReport = reportBrowserAccess({
  baseUrl: config.BETTER_AUTH_URL,
  session: builtInAuth.browserSession(),
  hasOrganization: builtInAuth.hasOrganization,
});
const telemetry = createTelemetry({ serviceName: 'malm-api', logger: apiLogger });
const store = createObjectStore(
  {
    endpoint: config.S3_ENDPOINT,
    region: config.S3_REGION,
    accessKeyId: config.S3_ACCESS_KEY_ID,
    secretAccessKey: config.S3_SECRET_ACCESS_KEY,
  },
  telemetry.operations,
);
const secrets = await loadSecretCipher(config.SECRET_KEYS_FILE);
const claudeClient = claudeClientSettings(config);
const flags = config.OFREP_ENDPOINT
  ? flagClient({ endpoint: config.OFREP_ENDPOINT, token: config.OFREP_TOKEN })
  : undefined;
const isBillingFlagOn = flags
  ? remoteFlag(flags, 'billing-page', (reason) => {
      apiLogger.warn({ reason }, 'The billing-page flag could not be read.');
    })
  : () => true;
const isBillingEnabled = config.BILLING_TAB === '1' ? isBillingFlagOn : () => false;
const servers = await buildServers({
  ...(secrets ? { secrets } : {}),
  ...(claudeClient ? { claudeClient } : {}),
  ...(config.SECRET_OAUTH_REDIRECT_URI
    ? { secretRedirectUri: config.SECRET_OAUTH_REDIRECT_URI }
    : {}),
  telemetry,
  pool,
  trustedProxy: config.TRUSTED_PROXY,
  builtInAuth: {
    handler: builtInAuth.handler,
    emailCode: smtp !== undefined,
    ...(socialProviders.length > 0 ? { social: { providers: socialProviders } } : {}),
  },
  webApp: {
    ...(config.WEB_APP_ORIGIN ? { origin: config.WEB_APP_ORIGIN } : {}),
    previewDomain: config.WEB_APP_PREVIEW_DOMAIN,
    apiOrigin: new URL(config.BETTER_AUTH_URL).origin,
    verifySession: builtInAuth.verifySession,
  },
  ...(existsSync(webAppDirectory) ? { webAppDirectory } : {}),
  verifyBuiltInApiKey: builtInAuth.verifyApiKey,
  builtInApiKeys: {
    create: builtInAuth.createOrganizationApiKey,
    list: builtInAuth.listOrganizationApiKeys,
    revoke: builtInAuth.revokeOrganizationApiKey,
    creator: builtInAuth.apiKeyCreatorId,
  },
  organizationLogos: builtInAuth.organizationLogos,
  builtInCli: {
    verify: builtInAuth.verifyCliAccessToken,
    userIdentity: builtInAuth.cliIdentity,
    requireAdmin: builtInAuth.requireCliAdmin,
  },
  ...(config.MIN_CLI_VERSION ? { minimumCliVersion: config.MIN_CLI_VERSION } : {}),
  isBillingEnabled,
  refusedSandboxProviders: config.REFUSED_SANDBOX_PROVIDERS,
  logger: apiLoggerOptions,
  storage: { store, bucket: config.S3_BUCKET },
  browserReport,
  publicationBucket: config.S3_PUBLICATION_BUCKET,
});
const close = async () => {
  await Promise.all([servers.publicApi.close(), servers.privateApi.close()]);
  await builtInAuth.close();
  await telemetry.shutdown().catch(() => undefined);
  store.close();
  await pool.$client.end();
};
process.once('SIGINT', () => {
  void close();
});
process.once('SIGTERM', () => {
  void close();
});
try {
  await servers.publicApi.listen({ host: config.API_HOST, port: config.API_PORT });
  await servers.privateApi.listen({ host: config.API_PRIVATE_HOST, port: config.API_PRIVATE_PORT });
} catch (error) {
  await close();
  const code = errorCode(error);
  throw new InvariantError(
    `API startup failed${code ? ` (${code})` : ''}. Check private database and listener configuration.`,
    { cause: error },
  );
}
