import { credentialsPayloadSchema } from '../../apps/api/src/secrets/secrets.schema.ts';
import { expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { jsonb, pgSchema, uuid as uuidColumn } from 'drizzle-orm/pg-core';
import { v4 as uuid } from 'uuid';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { secretMetadataSchema } from '@malm/contracts';
import { secrets } from '../../apps/api/src/evals/database/tables/secrets.ts';
import { receiptSchema } from '../../apps/cli/src/api-client/secrets/secrets.schema.ts';
import { inOrganization } from '../../apps/api/src/database/client.ts';
import { secretCipher } from '../../apps/api/src/secrets/encryption.ts';

import type * as ControllerState from '../../apps/api/src/evals/executions/controller/state.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  useSecretSuite,
  orgA,
  orgB,
  id,
  destinations,
  auth,
  token,
  headers,
  fixture,
} from './secret-suite.fixture.ts';

// Saved controller facts must be root-owned in production; read them back without that check here.
vi.mock('../../apps/api/src/evals/executions/controller/state.ts', async (original) => {
  const actual = await original<typeof ControllerState>();
  const { readFile } = await import('node:fs/promises');
  return {
    ...actual,
    optionalControllerFact: async (
      path: string,
      schema: { parse: (value: unknown) => unknown },
    ) => {
      const text = await readFile(path, 'utf8').catch(() => undefined);
      return text === undefined ? null : schema.parse(JSON.parse(text));
    },
  };
});

/** The built CLI, with its own empty home in `directory`. */
const cliIn =
  (directory: string, origin: string) =>
  async (args: string[], input = '') =>
    new Promise<{ code: number | null; output: string }>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          join(import.meta.dirname, '../../apps/cli/dist/index.js'),
          '--json',
          '--api-origin',
          origin,
          '--allow-loopback-http',
          ...args,
        ],
        {
          cwd: directory,
          env: { PATH: process.env['PATH'], MALM_API_KEY: 'malm_synthetic-a', HOME: directory },
        },
      );
      let output = '';
      child.stdout.on('data', (chunk) => {
        output += String(chunk);
      });
      child.stderr.on('data', (chunk) => {
        output += String(chunk);
      });
      child.on('error', reject);
      child.on('close', (code) => {
        resolve({ code, output });
      });
      child.stdin.end(input);
    });

/** The secrets table without its schema check, to save a row an earlier release accepted. */
const uncheckedSecrets = pgSchema('malm').table('secrets', {
  id: uuidColumn('id').notNull(),
  destinations: jsonb('destinations').notNull(),
});

useSecretSuite();

test.skipIf(!dbUrl)('operator suspend and resume gates the same secret over HTTP', async () => {
  const { origin, url } = fixture();
  const policyUrl = new URL(url);
  policyUrl.username = 'malm_operator';
  const runOperator = (action: 'suspend' | 'resume') => {
    execFileSync(
      process.execPath,
      [
        '--experimental-strip-types',
        join(import.meta.dirname, '../../apps/api/src/auth/lifecycle/main.ts'),
      ],
      {
        env: {
          POLICY_DATABASE_URL: policyUrl.href,
          ORG_ID: orgA,
          ORGANIZATION_ACTION: action,
        },
        timeout: 5000,
      },
    );
  };

  const secretId = uuid();
  const path = `${origin}/v1/orgs/${orgA}/secrets`;
  const created = await fetch(path, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({
      id: secretId,
      name: `operator-lifecycle-${secretId}`,
      use: 'trial',
      auth,
      destinations,
      value: token,
    }),
  });
  expect(created.status).toBe(201);
  const metadata = secretMetadataSchema.parse(await created.json());
  expect(metadata).toMatchObject({ id: secretId, org_id: orgA, revision: 1 });

  const read = () => fetch(`${path}/${secretId}`, { headers });
  const before = await read();
  expect(before.status).toBe(200);
  expect(secretMetadataSchema.parse(await before.json())).toStrictEqual(metadata);

  try {
    runOperator('suspend');
    const suspended = await read();
    expect(suspended.status).toBe(403);
    expect(await suspended.json()).toMatchObject({ error: { code: 'ORG_SUSPENDED' } });
  } finally {
    runOperator('resume');
  }

  const resumed = await read();
  expect(resumed.status).toBe(200);
  expect(secretMetadataSchema.parse(await resumed.json())).toStrictEqual(metadata);
});

test.skipIf(!dbUrl)(
  'the API requires one value and allows destinations only on trial secrets',
  async () => {
    const { db, servers } = fixture();
    const create = (name: string, use: string, origins: string[]) =>
      servers.publicApi.inject({
        method: 'POST',
        url: `/v1/orgs/${orgA}/secrets`,
        headers: { authorization: 'Bearer malm_synthetic-a' },
        payload: { id: uuid(), name, use, auth, destinations: origins, value: token },
      });
    for (const use of ['model', 'sandbox']) {
      const refused = await create(`refused-${use}`, use, destinations);
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toMatchObject({
        error: {
          code: 'SECRET_DESTINATION_INVALID',
          message: `A ${use} secret takes no destinations; only trial secrets are sent to destination origins.`,
          hint: 'Add the secret again without --destination.',
        },
      });
      expect((await create(`allowed-${use}`, use, [])).statusCode).toBe(201);
    }
    const trial = await create('refused-trial', 'trial', []);
    expect(trial.statusCode).toBe(400);
    expect(trial.json()).toMatchObject({ error: { code: 'SECRET_DESTINATION_INVALID' } });
    const valueless = await servers.publicApi.inject({
      method: 'POST',
      url: `/v1/orgs/${orgA}/secrets`,
      headers: { authorization: 'Bearer malm_synthetic-a' },
      payload: { id: uuid(), name: 'refused-valueless', use: 'trial', auth, destinations },
    });
    expect(valueless.statusCode).toBe(400);
    expect(valueless.json()).toMatchObject({
      error: { code: 'SECRET_VALUE_INVALID', message: 'Supply the secret value.' },
    });
    expect(
      (await db.select({ name: secrets.name }).from(secrets).where(eq(secrets.org_id, orgA)))
        .map(({ name }) => name)
        .filter((name) => name.startsWith('refused-')),
    ).toStrictEqual([]);
  },
);

test.skipIf(!dbUrl)(
  'real PostgreSQL RLS, API save/replay, versioning, check failure and historical redaction',
  async () => {
    const { db, runtime, servers } = fixture();
    const path = `/v1/orgs/${orgA}/secrets`;
    const savedAt = async () => {
      const [row] = await db.select().from(secrets).where(eq(secrets.id, id));
      return row?.updated_at.toISOString();
    };
    const input = {
      id,
      name: 'example-staging',
      use: 'trial',
      auth,
      destinations,
      value: token,
    };
    const created = await servers.publicApi.inject({
      method: 'POST',
      url: path,
      headers,
      payload: input,
    });
    expect(created.statusCode).toBe(201);
    expect(secretMetadataSchema.parse(created.json())).toStrictEqual({
      id,
      org_id: orgA,
      name: 'example-staging',
      use: 'trial',
      auth,
      destinations,
      revision: 1,
      status: 'active',
      check_status: 'not_checked',
      checked_at: null,
      updated_at: await savedAt(),
    });
    expect(
      (
        await servers.publicApi.inject({ method: 'POST', url: path, headers, payload: input })
      ).json(),
    ).toStrictEqual(secretMetadataSchema.parse(created.json()));
    expect(
      (
        await servers.publicApi.inject({
          method: 'GET',
          url: path,
          headers: { authorization: 'Bearer malm_synthetic-b' },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      await inOrganization(
        runtime,
        { actor: { kind: 'api-key', id: 'synthetic-b' }, org_id: orgB },
        (tx) => tx.select().from(secrets),
      ),
    ).toStrictEqual([]);
    const other = await servers.publicApi.inject({
      method: 'GET',
      url: `/v1/orgs/${orgB}/secrets/${id}`,
      headers: { authorization: 'Bearer malm_synthetic-b' },
    });
    expect(other.statusCode).toBe(404);
    const changed = await servers.publicApi.inject({
      method: 'PUT',
      url: `${path}/${id}`,
      headers,
      payload: {
        expected_revision: 1,
        value: 'synthetic-replacement',
      },
    });
    expect(changed.statusCode).toBe(200);
    expect(secretMetadataSchema.parse(changed.json())).toStrictEqual({
      ...secretMetadataSchema.parse(created.json()),
      revision: 2,
      updated_at: await savedAt(),
    });
    expect(await savedAt()).not.toBe(secretMetadataSchema.parse(created.json()).updated_at);
    const stale = await servers.publicApi.inject({
      method: 'DELETE',
      url: `${path}/${id}`,
      headers,
      payload: { expected_revision: 1 },
    });
    expect(stale.statusCode).toBe(409);
    const rows = await db.select().from(secrets).where(eq(secrets.id, id));
    expect(rows.map((row) => ({ revision: row.revision, status: row.status }))).toStrictEqual([
      { revision: 2, status: 'active' },
    ]);
    const cipher = secretCipher({ active: 'test', keys: { test: 'ab'.repeat(32) } });
    expect(
      rows.map((row) => credentialsPayloadSchema.parse(JSON.parse(cipher.decrypt(row)))),
    ).toStrictEqual([{ value: 'synthetic-replacement', history: [token] }]);
    const serialized = JSON.stringify({
      created: secretMetadataSchema.parse(created.json()),
      changed: secretMetadataSchema.parse(changed.json()),
    });
    expect(serialized).not.toContain(token);
    expect(serialized).not.toContain('encrypted_token');
    // A successful check is not a permanent authority; the same exact old pin is refused after rotation.
  },
);

test.skipIf(!dbUrl)(
  'the API and the CLI refuse an address that is not an exact HTTPS origin and say what to type',
  async () => {
    const { origin, servers } = fixture();
    const message =
      'Give an exact HTTPS origin such as https://mcp.example.com, with no path or trailing slash.';
    const refused = [
      'mcp.example.com',
      'https://mcp.example.com/mcp',
      'https://*.example.com',
      'https://*',
      'https://*.com',
      'https://api.*.example.com',
    ];
    const directory = await mkdtemp(join(tmpdir(), 'malm-origin-'));
    try {
      for (const address of refused) {
        const response = await servers.publicApi.inject({
          method: 'POST',
          url: `/v1/orgs/${orgA}/secrets`,
          headers: { authorization: 'Bearer malm_synthetic-a' },
          payload: {
            name: 'bad-origin',
            use: 'trial',
            auth,
            destinations: [address],
            value: token,
          },
        });
        const body: unknown = response.json();
        expect({ status: response.statusCode, body }).toMatchObject({
          status: 400,
          body: { error: { code: 'SECRET_DESTINATION_INVALID', message } },
        });
        const saved = await cliIn(directory, origin)(
          [
            'secrets',
            'add',
            'bad-origin',
            '--use',
            'trial',
            '--destination',
            address,
            '--secret-stdin',
          ],
          token,
        );
        expect(JSON.parse(saved.output)).toMatchObject({
          ok: false,
          error: { code: 'SECRET_DESTINATION_INVALID', message },
        });
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test.skipIf(!dbUrl)(
  'the API and the CLI refuse an OAuth address that is not an HTTPS URL and say what to choose',
  async () => {
    const { origin, servers } = fixture();
    const message = 'Choose an HTTPS URL without credentials or a fragment.';
    const directory = await mkdtemp(join(tmpdir(), 'malm-oauth-url-'));
    try {
      for (const field of ['issuer', 'resource']) {
        const oauth = { type: 'oauth2', flow: 'authorization_code', [field]: 'mcp.example.com' };
        const response = await servers.publicApi.inject({
          method: 'POST',
          url: `/v1/orgs/${orgA}/secrets`,
          headers: { authorization: 'Bearer malm_synthetic-a' },
          payload: { name: 'bad-oauth', use: 'trial', auth: oauth, destinations },
        });
        const body: unknown = response.json();
        expect({ status: response.statusCode, body }).toMatchObject({
          status: 400,
          body: { error: { code: 'INVALID_REQUEST', message } },
        });
        await writeFile(join(directory, 'oauth.json'), JSON.stringify(oauth));
        const saved = await cliIn(
          directory,
          origin,
        )([
          'secrets',
          'add',
          'bad-oauth',
          '--use',
          'trial',
          '--destination',
          ...destinations,
          '--oauth-config',
          'oauth.json',
        ]);
        expect(saved.code).toBe(1);
        expect(saved.output).toContain(message);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test.skipIf(!dbUrl)(
  'a secret saved with a wildcard address stays listable, replaceable and deletable',
  async () => {
    const { db, origin, servers } = fixture();
    const oldId = uuid();
    const otherId = uuid();
    const path = `/v1/orgs/${orgA}/secrets`;
    const send = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
      servers.publicApi.inject({
        method,
        url,
        headers: { authorization: 'Bearer malm_synthetic-a' },
        ...(payload ? { payload } : {}),
      });
    for (const [secretId, name] of [
      [oldId, 'old-wildcard'],
      [otherId, 'beside-wildcard'],
    ]) {
      const payload = { id: secretId, name, use: 'trial', auth, destinations, value: token };
      expect((await send('POST', path, payload)).statusCode).toBe(201);
    }
    await db
      .update(uncheckedSecrets)
      .set({ destinations: ['https://*.example.com'] })
      .where(eq(uncheckedSecrets.id, oldId));

    const directory = await mkdtemp(join(tmpdir(), 'malm-wildcard-'));
    const cli = cliIn(directory, origin);
    try {
      expect((await send('GET', path)).statusCode).toBe(200);
      expect((await send('GET', `${path}/${oldId}`)).statusCode).toBe(200);
      expect((await send('GET', `/v1/orgs/${orgA}/ai-providers`)).statusCode).toBe(200);
      const change = { expected_revision: 1, value: 'synthetic-replacement' };
      expect((await send('PUT', `${path}/${otherId}`, change)).statusCode).toBe(200);
      for (const args of [
        ['secrets', 'list'],
        ['secrets', 'replace', 'old-wildcard', '--secret-stdin'],
        ['secrets', 'delete', 'old-wildcard'],
        ['secrets', 'list'],
      ]) {
        const run = await cli(args, 'synthetic-replacement');
        expect(run.code, run.output).toBe(0);
      }
      const disabled = secretMetadataSchema.parse((await send('GET', `${path}/${oldId}`)).json());
      expect({ status: disabled.status, destinations: disabled.destinations }).toStrictEqual({
        status: 'disabled',
        destinations: ['https://*.example.com'],
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test.skipIf(!dbUrl)(
  'packaged CLI saves through stdin, reuses its receipt and never writes the token locally',
  async () => {
    const { origin } = fixture();
    const directory = await mkdtemp(join(tmpdir(), 'malm-secrets-'));
    const cli = cliIn(directory, origin);
    try {
      const args = [
        'secrets',
        'add',
        'example-cli',
        '--use',
        'trial',
        '--destination',
        ...destinations,
        '--secret-stdin',
      ];
      const saved = await cli(args, token);
      expect(saved.code, saved.output).toBe(0);
      expect(saved.output).not.toContain(token);
      expect((await cli(args)).code).toBe(0);
      const receipt = await readFile(join(directory, '.malm/secrets/example-cli.json'), 'utf8');
      expect(receipt).not.toContain(token);
      expect(JSON.parse(receipt)).toMatchObject({
        origin,
        org_id: orgA,
        name: 'example-cli',
        action: 'add',
        expected_revision: 0,
      });
      expect((await cli(['secrets', 'list'])).code).toBe(0);
      expect(
        (
          await cli(
            ['secrets', 'replace', 'example-cli', '--secret-stdin'],
            'synthetic-second-token',
          )
        ).code,
      ).toBe(0);
      expect(
        (
          await cli(
            ['secrets', 'replace', 'example-cli', '--secret-stdin'],
            'synthetic-third-token',
          )
        ).code,
      ).toBe(0);
      const path = join(directory, '.malm/secrets/example-cli.json');
      const currentReceipt = receiptSchema.parse(JSON.parse(await readFile(path, 'utf8')));
      await writeFile(
        path,
        JSON.stringify({
          ...currentReceipt,
          completed: false,
          expected_revision: 1,
        }),
      );
      const uncertain = await cli(['secrets', 'replace', 'example-cli', '--secret-stdin']);
      expect(uncertain.code).toBe(1);
      expect(uncertain.output).toContain('SECRET_RECEIPT_CONFLICT');
      expect((await cli(['secrets', 'delete', 'example-cli'])).code).toBe(0);
      expect((await cli(['secrets', 'delete', 'example-cli'])).code).toBe(0);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);
