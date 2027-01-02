import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import {
  createServer as createPlainServer,
  request as httpRequest,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import { expect } from 'vitest';
import type { Browser } from 'playwright';
import { v4 as uuid } from 'uuid';
import { adminResetOutputSchema } from '../api/built-in-auth.schema.ts';
import { runAuthAdmin } from '../../apps/api/src/auth/built-in/admin.ts';
import { createBuiltInAuth } from '../../apps/api/src/auth/built-in/index.ts';
import { createMailer } from '../../apps/api/src/auth/built-in/mail.ts';
import { openDatabase } from '../../apps/api/src/database/connection.ts';
import { migrate } from '../../apps/api/src/database/migrate.ts';
import { secretCipher } from '../../apps/api/src/secrets/encryption.ts';
import { buildServers } from '../../apps/api/src/server.ts';
import {
  createSuiteDatabase,
  enableRoleLogin,
  rolePassword as sharedRolePassword,
} from '../support/disposable-postgres.fixture.ts';
import { startFakeSmtp } from '../support/fake-smtp.fixture.ts';
import { createFinishedExecution } from '../support/finished-run.fixture.ts';
import { startFakeS3 } from '../support/object-storage.fixture.ts';

/** Production shape: the app and the API on two subdomains of one parent domain, over HTTPS. */
export const parent = 'malm-web.test';
export const appOrigin = `https://app.${parent}`;
export const apiOrigin = `https://api.${parent}`;
export const password = 'correct horse battery staple';

/** Calls the server it came from, as on a self-hosted server. */
const dist = resolve(import.meta.dirname, '../../apps/web/dist');
/** Built for `apiOrigin`, as on its own address. */
export const hostedDist = resolve(import.meta.dirname, '../../apps/web/.local/dist');
const rolePassword = 'web-test-only';
const secret = 'web-app-integration-secret-32-chars-long';
const types: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
};

const selfSignedCert = (directory: string) => {
  const key = join(directory, 'key.pem');
  const cert = join(directory, 'cert.pem');
  execFileSync(
    'openssl',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', `/CN=*.${parent}`]
      .concat(['-addext', `subjectAltName=DNS:app.${parent},DNS:api.${parent}`])
      .concat(['-keyout', key, '-out', cert]),
    { stdio: 'ignore' },
  );
  const publicKey = new X509Certificate(readFileSync(cert)).publicKey;
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  return {
    key: readFileSync(key),
    cert: readFileSync(cert),
    keyHash: createHash('sha256').update(spki).digest('base64'),
  };
};

const serveApp = (url: string, response: ServerResponse) => {
  const { pathname } = new URL(url, appOrigin);
  const file = join(hostedDist, pathname);
  const found = file.startsWith(hostedDist) && existsSync(file) && pathname !== '/';
  const path = found ? file : join(hostedDist, 'index.html');
  response.setHeader('content-type', types[path.slice(path.lastIndexOf('.'))] ?? 'text/plain');
  response.end(readFileSync(path));
};

const proxy = (port: number, from: IncomingMessage, to: ServerResponse) => {
  const upstream = httpRequest(
    { host: '127.0.0.1', port, method: from.method, path: from.url, headers: from.headers },
    (response) => {
      to.writeHead(response.statusCode ?? 502, response.headers);
      response.pipe(to);
    },
  );
  // The API closes early on a body over its limit; the rest of that body then has nowhere to go.
  upstream.on('error', () => {
    if (!to.headersSent) {
      to.destroy();
    }
  });
  from.pipe(upstream);
};

type FinishedExecution = Awaited<ReturnType<typeof createFinishedExecution>>;

type ExecutionState =
  'done' | 'queued' | 'running' | 'settled' | 'failed' | 'cancelled' | 'analysisFailed';

/** Why the `failed` state says the run failed: words no screen may show. */
export const runFailure = {
  code: 'PREPARATION_FAILED',
  message: 'setup.sh exited 1: npm install --secret-prompt',
  next: 'Fix the setup script and run again.',
};

/** Over without results; only a failed one says why. */
const endWithoutResults = async (
  admin: Parameters<typeof createFinishedExecution>[0]['admin'],
  id: ReturnType<typeof sql>,
  state: ExecutionState | undefined,
) => {
  if (state !== 'failed' && state !== 'cancelled' && state !== 'analysisFailed') {
    return;
  }
  // `analysisFailed`: the trials are not to blame; the report's analysis is.
  const status = state === 'failed' ? 'failed' : 'cancelled';
  const analysis = state === 'analysisFailed' ? 'error' : 'cancelled';
  await admin.execute(sql`UPDATE malm.executions SET status=${status} WHERE id=${id}`);
  await admin.execute(sql`UPDATE malm.attempts SET status=${status} WHERE execution_id=${id}`);
  await admin.execute(sql`UPDATE malm.analyses SET status=${analysis} WHERE execution_id=${id}`);
  const action =
    state === 'failed'
      ? JSON.stringify({ failure: 'preparation_failed', failure_cause: runFailure })
      : null;
  await admin.execute(sql`UPDATE malm.execution_states SET result_head=NULL,action=${action}::jsonb
    WHERE execution_id=${id}`);
};

/** Moves a finished run into the state and the verdicts a test asks for. */
const shapeExecution = async (
  admin: Parameters<typeof createFinishedExecution>[0]['admin'],
  {
    orgId,
    run,
    state,
    passed,
  }: {
    orgId: string;
    run: FinishedExecution;
    state: ExecutionState | undefined;
    passed: number | undefined;
  },
) => {
  const id = sql`${run.executionId}::uuid`;
  if (state === 'done') {
    await admin.execute(
      sql`INSERT INTO malm.analyses(org_id,execution_id,request_id,request_sha256,source,reviewer_index,reviewer_agent,status)
        VALUES (${orgId}::uuid,${id},${run.requestId}::uuid,${'a'.repeat(64)},${'{"kind":"baseline"}'}::jsonb,0,${'{}'}::jsonb,'completed')`,
    );
  }
  if (state === 'running' || state === 'queued') {
    await admin.execute(sql`UPDATE malm.executions SET status=${state} WHERE id=${id}`);
    await admin.execute(sql`UPDATE malm.attempts SET status=${state} WHERE execution_id=${id}`);
    await admin.execute(
      sql`UPDATE malm.execution_states SET result_head=NULL WHERE execution_id=${id}`,
    );
  }
  if (passed !== undefined) {
    for (const [index, trialId] of run.trialIds.entries()) {
      await admin.execute(sql`UPDATE malm.attempts SET capture=jsonb_set(capture,'{outcome}',
          jsonb_build_object('manifest_sha256',checkpoint->>'sha256','trial_id',trial_id,'attempt',attempt,
            'grade_sha256',repeat('a', 64),'verdict',${index < passed ? 'passed' : 'failed'}::text))
        WHERE execution_id=${id} AND trial_id=${trialId}`);
    }
  }
  await endWithoutResults(admin, id, state);
  if (state === 'settled') {
    await admin.execute(sql`UPDATE malm.executions SET status='running' WHERE id=${id}`);
    await admin.execute(
      sql`UPDATE malm.execution_states SET result_head=NULL WHERE execution_id=${id}`,
    );
  }
};

/**
 * A real API on a disposable Postgres with a fake SMTP server, and the built web app, both behind
 * one HTTPS listener that answers for `app.` and `api.` hosts.
 */
export type WebAppStack = Awaited<ReturnType<typeof startWebAppStack>>;

const requireBuild = (loopback?: boolean) => {
  if (!existsSync(join(loopback ? dist : hostedDist, 'index.html'))) {
    throw new Error(
      loopback
        ? 'Build the web app first: pnpm --filter @malm/web build'
        : `Build the web app first: VITE_API_ADDRESS=${apiOrigin} pnpm --filter @malm/web build --outDir .local/dist`,
    );
  }
};

const freePort = async () => {
  const probe = createPlainServer();
  await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done));
  const address = probe.address();
  await new Promise((done) => probe.close(done));
  expect.assert(address && typeof address !== 'string');
  return address.port;
};

/** Where the two stacks differ: the hosted one serves the app on an origin of its own. */
const site = async (loopback?: boolean, published?: boolean) => {
  if (!loopback) {
    return {
      port: 0,
      baseUrl: apiOrigin,
      auth: { webAppOrigin: appOrigin },
      webApp: { origin: appOrigin },
      files: {},
      env: { WEB_APP_ORIGIN: appOrigin },
    };
  }
  const port = await freePort();
  return {
    port,
    baseUrl: `http://127.0.0.1:${String(port)}`,
    auth: { localSignIn: !published },
    webApp: {},
    files: { webAppDirectory: dist },
    env: { LOCAL_SIGN_IN: published ? '0' : '1' },
  };
};

/**
 * `mail: false` is a server with no mail settings: no emailed codes, so people use passwords.
 * `loopback: true` is the local server's shape: the API serves the app on one plain-http address.
 */
export const startWebAppStack = async ({
  mail = true,
  loopback,
  published,
  ...server
}: {
  mail?: boolean;
  loopback?: boolean;
  /** A loopback-addressed server that `server up` also published to the network. */
  published?: boolean;
  isBillingEnabled?: () => boolean;
  claudeClient?: NonNullable<Parameters<typeof buildServers>[0]['claudeClient']>;
  logger?: Parameters<typeof buildServers>[0]['logger'];
} = {}) => {
  requireBuild(loopback);
  const certDirectory = mkdtempSync(join(tmpdir(), 'malm-web-cert-'));
  const database = await createSuiteDatabase('web');
  const admin = openDatabase(database.url);
  await admin.execute(
    sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='malm_api') THEN CREATE ROLE malm_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS; END IF; END $$`,
  );
  await migrate(database.url);
  for (const role of ['malm_api', 'malm_auth']) {
    await admin.execute(sql.raw(`ALTER ROLE ${role} LOGIN PASSWORD '${rolePassword}'`));
  }
  const roleUrl = (role: string) => {
    const value = new URL(database.url);
    value.username = role;
    value.password = rolePassword;
    return value.href;
  };
  const runtime = openDatabase(roleUrl('malm_api'));
  // The controller role is shared with other suites: take their lock and password.
  await enableRoleLogin('malm_controller');
  const controllerUrl = new URL(database.url);
  controllerUrl.username = 'malm_controller';
  controllerUrl.password = sharedRolePassword;
  const controller = openDatabase(controllerUrl.href);
  const bucket = 'web-app-fixture';
  const s3 = await startFakeS3(bucket);
  const smtp = await startFakeSmtp();
  const { port, baseUrl, auth, webApp, files, env } = await site(loopback, published);
  const builtInAuth = await createBuiltInAuth({
    databaseUrl: roleUrl('malm_auth'),
    secret,
    baseUrl,
    ...auth,
    ...(mail
      ? { mail: createMailer(smtp.settings, () => undefined, { rejectUnauthorized: false }) }
      : {}),
  });
  const servers = await buildServers({
    pool: runtime,
    builtInAuth: { handler: builtInAuth.handler, emailCode: mail },
    webApp: {
      ...webApp,
      apiOrigin: baseUrl,
      verifySession: builtInAuth.verifySession,
    },
    ...files,
    storage: { store: s3.store, bucket },
    secrets: secretCipher({ active: 'test', keys: { test: 'ab'.repeat(32) } }),
    ...server,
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
  });
  const apiPort = Number(new URL(await servers.publicApi.listen({ host: '127.0.0.1', port })).port);
  const { keyHash, ...certificate } = selfSignedCert(certDirectory);
  const edge = createServer(certificate, (from, to) => {
    if (from.headers.host?.startsWith('api.')) {
      proxy(apiPort, from, to);
    } else {
      serveApp(from.url ?? '/', to);
    }
  });
  await new Promise<void>((done) => edge.listen(0, '127.0.0.1', done));
  const edgeAddress = edge.address();
  if (!edgeAddress || typeof edgeAddress === 'string') {
    throw new Error('The HTTPS listener did not bind a TCP port.');
  }
  const edgePort = edgeAddress.port;

  const createUser = async (verified = false) => {
    const id = uuid().slice(0, 8);
    const context = await builtInAuth.auth.$context;
    const user = await context.internalAdapter.createUser(
      { email: `web-${id}@example.test`, name: `Web ${id}`, emailVerified: verified },
      { method: 'admin' },
    );
    await context.internalAdapter.linkAccount({
      userId: user.id,
      providerId: 'credential',
      accountId: user.id,
      password: await context.password.hash(password),
    });
    return { id, user };
  };

  /** A user who owns an organization. */
  const createMember = async () => {
    const { id, user } = await createUser();
    const organization = await builtInAuth.auth.api.createOrganization({
      body: { name: `Web ${id}`, slug: `web-${id}`, userId: user.id },
    });
    return {
      userId: user.id,
      email: user.email,
      name: user.name,
      organizationId: organization.id,
      organizationName: organization.name,
    };
  };

  /** A user with the `member` role, or the one asked for, in an existing organization. */
  const addMember = async (organizationId: string, role: 'member' | 'admin' = 'member') => {
    const { user } = await createUser();
    await builtInAuth.auth.api.addMember({
      body: { userId: user.id, organizationId, role },
    });
    return user.email;
  };

  const signInCookie = async (email: string) => {
    const { headers } = await builtInAuth.auth.api.signInEmail({
      body: { email, password },
      returnHeaders: true,
    });
    return headers
      .getSetCookie()
      .map((cookie) => cookie.split(';')[0])
      .join('; ');
  };

  /** A page on the app origin, signed in as the user: the session cookie is set for the API host. */
  const signedInPage = async (browser: Browser, email: string) => {
    const context = await browser.newContext();
    const cookies = (await signInCookie(email)).split('; ').map((pair) => {
      const split = pair.indexOf('=');
      return { name: pair.slice(0, split), value: pair.slice(split + 1), url: apiOrigin };
    });
    await context.addCookies(cookies);
    const page = await context.newPage();
    // On the app's origin, so page.evaluate calls to the API are cross-origin with credentials, as in the app.
    await page.goto(`${appOrigin}/`);
    return page;
  };

  /** An existing user invited to another member's organization. */
  const createInvitation = async ({
    newPerson = false,
    email,
  }: { newPerson?: boolean; email?: string } = {}) => {
    const owner = await createMember();
    const invitee = newPerson
      ? { email: email ?? `new-${uuid().slice(0, 8)}@example.test` }
      : (await createUser(true)).user;
    const invitation = await builtInAuth.auth.api.createInvitation({
      body: {
        email: invitee.email,
        role: 'member',
        organizationId: owner.organizationId,
      },
      headers: new Headers({ cookie: await signInCookie(owner.email) }),
    });
    return {
      invitationId: invitation.id,
      inviteeEmail: invitee.email,
      inviterEmail: owner.email,
      inviterName: owner.name,
      organizationId: owner.organizationId,
    };
  };

  /** One operator command, run as inside the API container. */
  const operator = (argv: string[]) =>
    runAuthAdmin(argv, {
      AUTH_DATABASE_URL: roleUrl('malm_auth'),
      BETTER_AUTH_SECRET: secret,
      BETTER_AUTH_URL: baseUrl,
      ...env,
    });

  const resetLink = async (email: string) => {
    const result = await operator(['reset-link', '--email', email]);
    if (!result.ok) {
      throw new Error(JSON.stringify(result));
    }
    return adminResetOutputSchema.parse(result.output).resetUrl;
  };

  return {
    operator,
    /** Every one-time token row, as the database holds it. */
    verificationRows: async () => {
      const { rows } = await admin.execute(
        sql`SELECT to_jsonb(v)::text AS row FROM auth.verification v`,
      );
      return rows.map((row) => String(row['row']));
    },
    expireVerifications: async () => {
      await admin.execute(
        sql`UPDATE auth.verification SET expires_at = now() - interval '1 second'`,
      );
    },
    admin,
    resetLink,
    /**
     * Chromium flags that send both hosts to the one HTTPS listener and trust its key. Not
     * `ignoreHTTPSErrors`: that restarts a request on each certificate error, and Chromium drops
     * the request after 32, which left pages without their stylesheet.
     */
    browserArgs: [
      `--ignore-certificate-errors-spki-list=${keyHash}`,
      `--host-resolver-rules=MAP app.${parent} 127.0.0.1:${String(edgePort)}, MAP api.${parent} 127.0.0.1:${String(edgePort)}`,
    ],
    createMember,
    addMember,
    /** Puts an existing user in another organization too. */
    join: async (userId: string, organizationId: string, role: 'member' | 'admin') => {
      await builtInAuth.auth.api.addMember({ body: { userId, organizationId, role } });
    },
    resetRateLimits: async () => {
      await admin.execute(sql`DELETE FROM auth.rate_limit`);
    },
    /** Gives the organization a company domain, as the sign-up rule does. */
    setDomain: async (orgId: string, domain: string) => {
      await admin.execute(sql`UPDATE auth.organization SET domain=${domain} WHERE id=${orgId}`);
    },
    /** The API without the HTTPS listener, for a caller with a bearer credential. */
    apiAddress: `http://127.0.0.1:${String(apiPort)}`,
    /** Every stored secret and pending sign-in row, as the database holds it. */
    storedCredentials: async () => {
      const { rows } = await admin.execute(
        sql`SELECT to_jsonb(s)::text AS row FROM malm.secrets s UNION ALL SELECT to_jsonb(p)::text FROM malm.plan_sign_ins p`,
      );
      return rows.map((row) => String(row['row']));
    },
    signedInPage,
    /**
     * A finished run with its stored trace, made by the real report step. `state: 'done'` also
     * finishes its analysis, which is what the API needs to call the run done; `state: 'running'`
     * turns it into a run with no results yet.
     */
    createFinishedExecution: async (
      orgId: string,
      options?: Pick<
        Parameters<typeof createFinishedExecution>[0],
        'reviews' | 'settings' | 'neverStarted' | 'evidenceLost'
      > & {
        /** `settled`: still running, with every trial over and no results yet. */
        state?: ExecutionState;
        /** Verdicts for the trials: this many passed, the rest failed. */
        passed?: number;
        /** Saved facts per trial, in `trialIds` order, over the fixture's own. */
        facts?: Partial<Record<'turns' | 'actions' | 'cost_usd' | 'duration_ms', number>>[];
      },
    ) => {
      const { state, passed, facts = [], ...seed } = options ?? {};
      const run = await createFinishedExecution({
        admin,
        controller,
        store: s3.store,
        bucket,
        orgId,
        ...seed,
      });
      await shapeExecution(admin, { orgId, run, state, passed });
      for (const [index, own] of facts.entries()) {
        await admin.execute(sql`UPDATE malm.attempts SET facts=facts||${JSON.stringify(own)}::jsonb
          WHERE execution_id=${run.executionId}::uuid AND trial_id=${run.trialIds[index]}`);
      }
      return run;
    },
    createInvitation,
    /** A run that just failed because the sandbox provider rejected the saved key. */
    rejectKey: async (orgId: string) => {
      const run = await createFinishedExecution({
        admin,
        controller,
        store: s3.store,
        bucket,
        orgId,
      });
      const id = sql`${run.executionId}::uuid`;
      await admin.execute(sql`UPDATE malm.executions SET created_at=now() WHERE id=${id}`);
      await admin.execute(sql`UPDATE malm.attempts SET sandbox=NULL,
        failure=${JSON.stringify({ cause: { code: 'SANDBOX_PROVIDER_KEY_REJECTED' } })}::jsonb
        WHERE execution_id=${id}`);
    },
    objectKeys: s3.keys,
    /** A signed-up user with no organization. */
    createUser: async () => (await createUser(true)).user,
    /** Mail the API sent, in order. */
    mail: smtp.received,
    close: async () => {
      edge.close();
      await servers.publicApi.close();
      await servers.privateApi.close();
      await servers.telemetry.shutdown();
      await builtInAuth.close();
      await runtime.$client.end();
      await controller.$client.end();
      await s3.close();
      await admin.$client.end();
      await smtp.close();
      await database.drop();
      rmSync(certDirectory, { recursive: true, force: true });
    },
  };
};
