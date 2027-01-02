import Fastify, { LogController } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { ActorPrincipal, SandboxProvider } from '@malm/contracts';
import type { Database } from './database/connection.ts';
import type { FastifyRequest, FastifyServerOptions } from 'fastify';
import {
  registerOpenApi,
  serializerCompiler,
  validatorCompiler,
  type ZodApp,
} from './openapi/openapi.ts';
import { checkRuntimeRole } from './database/client.ts';
import { internalRoutes } from './operations/internal-routes.ts';
import type { RequestContext } from './request-handling/request-context.ts';
import { assertRouteAccess } from './request-handling/route-access.ts';
import { apiErrorHandler } from './request-handling/error-handler.ts';
import { minimumCliVersionGate } from './request-handling/cli-version-gate.ts';
import { tenantScope } from './request-handling/tenant-scope.ts';
import { createTelemetry } from './observability/telemetry.ts';
import { observeRequests } from './observability/request-telemetry.ts';
import { authenticateRequests } from './auth/request-auth.ts';
import { webAppCors, type WebApp } from './auth/web-app.ts';
import { identityRoute } from './auth/identity-route.ts';
import { authOptionsRoute } from './auth/built-in/auth-options-route.ts';
import { builtInAuthRoutes } from './auth/built-in/auth-routes.ts';
import type { PageSocial } from './auth/built-in/social-page.ts';
import { serveWebApp } from './web-app/serve-web-app.ts';
import { evaluationRoutes } from './evals/definitions/routes.ts';
import { inputRoutes } from './evals/inputs/routes.ts';
import { executionRoutes } from './evals/executions/http/routes.ts';
import { currentServedModels, type ServedModels } from './evals/facts/live-prices.ts';
import { analysisRoutes } from './evals/analysis/routes.ts';
import { publicationRoutes } from './evals/publication/routes.ts';
import { resultRoutes } from './evals/results/http/routes.ts';
import { savedActionRoutes } from './evals/executions/saved/routes.ts';
import { attemptHistoryRoutes } from './evals/executions/history/routes.ts';
import type { createObjectStore } from '@malm/object-storage';
import { secretRoutes } from './secrets/routes.ts';
import { sandboxRoutes } from './sandboxes/routes.ts';
import { secretOAuthPublicRoutes } from './secrets/oauth-public-routes.ts';
import type { SecretCipher } from './secrets/encryption.ts';
import type { ClaudeClient } from './secrets/claude-client.schema.ts';
import type { BrowserReportAccess } from './auth/built-in/browser-session.ts';
import { browserReportRoutes } from './evals/results/http/browser-report.ts';
import { runResultsRoutes } from './evals/results/http/run-results.ts';
import {
  organizationApiKeyRoutes,
  type OrganizationApiKeys,
} from './auth/built-in/api-key-routes.ts';
import { organizationLogoRoutes } from './auth/built-in/logo-routes.ts';
import type { OrganizationLogos } from './auth/built-in/logo-store.ts';

type ServerOptions = {
  pool: Database;
  secrets?: SecretCipher;
  secretRedirectUri?: string;
  /** Absent leaves Claude plan sign-in off. */
  claudeClient?: ClaudeClient;
  /** Verified organization API key from the built-in identity service. */
  verifyBuiltInApiKey: (secret: string) => Promise<ActorPrincipal>;
  /**
   * The built-in identity service's CLI login credentials. A
   * `malm-credential-type: oauth` request whose token starts with the built-in
   * access prefix is verified here.
   */
  builtInCli: {
    verify: (
      token: string,
    ) => Promise<ActorPrincipal & { oauth_role: string; member_role: string }>;
    userIdentity: (userId: string) => Promise<{ email?: string }>;
    requireAdmin: (organizationId: string, userId: string) => Promise<void>;
  };
  builtInAuth: {
    handler: (request: Request) => Promise<Response>;
    /** Set only when Google or GitHub sign-in is configured. */
    social?: PageSocial;
    /** Set only when the server has a mail server, so it can send sign-in codes. */
    emailCode?: boolean;
  };
  /** Directory of the built web app to serve; unset, or with a web app origin, serves none. */
  webAppDirectory?: string;
  /**
   * The session login on `/v1`, on only with a web app origin (also CORS for it, and the only
   * origin it is taken from) or a served web app (the API's own origin); otherwise a cookie
   * is ignored there.
   */
  webApp?: Omit<WebApp, 'origin'> & {
    origin?: string;
    verifySession: (
      headers: Headers,
      orgId: string | undefined,
    ) => Promise<ActorPrincipal & { oauth_role: string; member_role: string }>;
  };
  /** Built-in organization API-key management. */
  builtInApiKeys: OrganizationApiKeys;
  /** Where each organization's logo key is kept; the logo routes need it and `storage`. */
  organizationLogos?: OrganizationLogos;
  minimumCliVersion?: string;
  /** Cloud only: the web app shows the Billing tab. */
  isBillingEnabled?: () => boolean | Promise<boolean>;
  /** Sandbox providers this server does not offer; none when unset. */
  refusedSandboxProviders?: SandboxProvider[];
  /** The model names each host serves; the public list when unset. */
  servedModels?: () => Promise<ServedModels>;
  logger?: FastifyServerOptions['logger'];
  /** IPs or CIDR ranges whose X-Forwarded-For the public listener trusts; unset or empty trusts none. */
  trustedProxy?: string[];
  telemetry?: ReturnType<typeof createTelemetry>;
  storage?: { store: ReturnType<typeof createObjectStore>; bucket: string };
  browserReport?: BrowserReportAccess;
  /** Bucket holding public run copies; unset leaves every public read a 404. */
  publicationBucket?: string;
};

const storageRoutes = (
  publicApi: ZodApp,
  options: ServerOptions,
  routes: {
    withTenant: ReturnType<typeof tenantScope>;
    traceparent: (request: FastifyRequest) => string | undefined;
    principals: RequestContext['principals'];
    refusedSandboxProviders: SandboxProvider[];
  },
) => {
  const { storage } = options;
  if (!storage) {
    return;
  }
  const { withTenant, traceparent } = routes;
  if (options.organizationLogos) {
    organizationLogoRoutes(publicApi, {
      withTenant,
      logos: options.organizationLogos,
      ...storage,
      principalOf: (request) => routes.principals.get(request),
    });
  }
  inputRoutes(publicApi, withTenant, storage);
  resultRoutes(publicApi, withTenant, storage);
  publicationRoutes(publicApi, { withTenant, ...storage });
  if (options.browserReport) {
    browserReportRoutes(publicApi, {
      ...options.browserReport,
      pool: options.pool,
      store: storage.store,
      bucket: storage.bucket,
      reportActor: (request, actor) => {
        routes.principals.set(request, {
          actor: { kind: 'user', id: actor.user_id },
          org_id: actor.org_id,
          oauth_role: actor.role,
        });
      },
    });
  }
  runResultsRoutes(publicApi, {
    pool: options.pool,
    withTenant,
    principalOrg: (request) => routes.principals.get(request)?.org_id,
    store: storage.store,
    bucket: storage.bucket,
    publicationBucket: options.publicationBucket,
    webOrigin: options.webApp?.origin,
  });
  analysisRoutes(publicApi, {
    withTenant,
    store: storage.store,
    bucket: storage.bucket,
    browserReport: options.browserReport,
  });
  executionRoutes(publicApi, {
    withTenant,
    refusedSandboxProviders: routes.refusedSandboxProviders,
    store: storage.store,
    bucket: storage.bucket,
    traceparent,
    servedModels: options.servedModels ?? currentServedModels,
  });
  savedActionRoutes(publicApi, withTenant, {
    refusedSandboxProviders: routes.refusedSandboxProviders,
    ...storage,
    traceparent,
  });
};

const publicAuthentication = (
  publicApi: ZodApp,
  options: ServerOptions & { cliVersionGate: ReturnType<typeof minimumCliVersionGate> },
  context: RequestContext,
) => {
  const { cliVersionGate } = options;
  const { webApp } = options;
  if (webApp?.origin) {
    webAppCors(publicApi, { ...webApp, origin: webApp.origin });
  }
  if (cliVersionGate) {
    publicApi.addHook('onRequest', cliVersionGate);
  }
  authenticateRequests(
    publicApi,
    {
      cli: options.builtInCli.verify,
      key: options.verifyBuiltInApiKey,
      ...(webApp && (webApp.origin || options.webAppDirectory)
        ? {
            session: {
              origin: webApp.origin ?? webApp.apiOrigin,
              apiOrigin: webApp.apiOrigin,
              previewDomain: webApp.previewDomain,
              verify: webApp.verifySession,
            },
          }
        : {}),
    },
    context,
  );
};

export const buildServers = async (options: ServerOptions) => {
  const cliVersionGate = minimumCliVersionGate(options.minimumCliVersion);
  const refusedSandboxProviders = options.refusedSandboxProviders ?? [];
  await checkRuntimeRole(options.pool);
  const telemetry = options.telemetry ?? createTelemetry();
  const context: RequestContext = { started: new WeakMap(), principals: new WeakMap() };
  const { principals } = context;
  const makeServer = async (listener: 'public' | 'private') => {
    const app = Fastify({
      requestTimeout: 0,
      routerOptions: { maxParamLength: 128 },
      logger: options.logger ?? false,
      logController: new LogController({
        disableRequestLogging: true,
        requestIdLogLabel: 'request_id',
      }),
      trustProxy: listener === 'public' && (options.trustedProxy ?? false),
    });
    app.setValidatorCompiler(validatorCompiler);
    app.setSerializerCompiler(serializerCompiler);
    if (listener === 'public') {
      await registerOpenApi(app);
    }
    app.addHook('onRoute', (route) => {
      assertRouteAccess(listener, route);
    });
    app.setErrorHandler(apiErrorHandler(context));
    observeRequests(app, context);
    return app.withTypeProvider<ZodTypeProvider>();
  };
  const publicApi = await makeServer('public');
  const privateApi = await makeServer('private');
  publicAuthentication(publicApi, { ...options, cliVersionGate }, context);
  builtInAuthRoutes(publicApi, options.builtInAuth, options.webApp?.origin);
  authOptionsRoute(publicApi, options.builtInAuth, options.isBillingEnabled ?? (() => false));
  const withTenant = tenantScope(options.pool, context);
  identityRoute(publicApi, context, {
    pool: options.pool,
    userIdentity: options.builtInCli.userIdentity,
  });
  secretRoutes(publicApi, withTenant, {
    cipher: options.secrets,
    redirectUri: options.secretRedirectUri,
    claudeClient: options.claudeClient,
    userOf: async (request) => {
      const actor = principals.get(request)?.actor;
      return actor?.kind === 'api-key' ? options.builtInApiKeys.creator(actor.id) : actor?.id;
    },
  });
  sandboxRoutes(publicApi, withTenant, {
    cipher: options.secrets,
    refused: refusedSandboxProviders,
  });
  organizationApiKeyRoutes(publicApi, {
    withTenant,
    manage: options.builtInApiKeys,
    principalOf: (request) => principals.get(request),
  });
  secretOAuthPublicRoutes(publicApi, {
    pool: options.pool,
    secrets: options.secrets,
    secretRedirectUri: options.secretRedirectUri,
    browserSession: options.browserReport?.authenticate,
    requireAdmin: options.builtInCli.requireAdmin,
  });
  evaluationRoutes(publicApi, withTenant);
  attemptHistoryRoutes(publicApi, withTenant);
  storageRoutes(publicApi, options, {
    withTenant,
    traceparent: () => telemetry.traceparent(),
    principals,
    refusedSandboxProviders,
  });
  // A web app with its own origin is the one address for the app.
  await serveWebApp(publicApi, options.webApp?.origin ? undefined : options.webAppDirectory);
  internalRoutes(privateApi, options.pool);
  return { publicApi, privateApi, telemetry };
};
