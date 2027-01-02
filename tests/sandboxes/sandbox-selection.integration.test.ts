import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID as uuid } from 'node:crypto';
import { afterAll, beforeEach, expect, test, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { jsonObjectSchema, sandboxProviderNames, sandboxSettingsSchema } from '@malm/contracts';
import { hostedEvalConfigSchema } from '@malm/eval-contracts';
import { config as fixtureConfig } from '../../apps/evals/src/execution/rerun.fixture.ts';
import {
  readSandboxSelection,
  requireOfferedSandbox,
} from '../../apps/api/src/sandboxes/service.ts';
import { previewExecution } from '../../apps/api/src/evals/executions/service.ts';
import { createCli } from '../../apps/cli/src/cli.ts';
import { printError } from '../../apps/cli/src/presentation.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  fixture,
  headers,
  orgA,
  orgB,
  tenantFor,
  useSecretSuite,
} from '../secrets/secret-suite.fixture.ts';

useSecretSuite();

let home = '';

beforeEach(async () => {
  if (home) {
    await rm(home, { recursive: true, force: true });
  }
  home = await mkdtemp(join(tmpdir(), 'malm-sandboxes-cli-'));
  vi.stubEnv('MALM_HOME', home);
  vi.stubGlobal('MALM_CLI_VERSION', '0.0.0-test');
});

afterAll(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  if (home) {
    await rm(home, { recursive: true, force: true });
  }
});

const collect = (target: string[]) => (chunk: string | Uint8Array) => {
  target.push(String(chunk));
  return true;
};

/** Run the real CLI against the suite's local API as one organization. */
const malm = async (argv: string[], key = 'malm_synthetic-a') => {
  vi.stubEnv('MALM_API_KEY', key);
  const { origin } = fixture();
  const stdout: string[] = [];
  const out = vi.spyOn(process.stdout, 'write').mockImplementation(collect(stdout));
  try {
    await createCli('/unused-package-root').parseAsync(
      ['--json', '--api-origin', origin, '--allow-loopback-http', ...argv],
      { from: 'user' },
    );
  } catch (error) {
    printError(error instanceof Error ? error : new Error('non-error failure'), 'json');
  } finally {
    out.mockRestore();
  }
  const exitCode = process.exitCode;
  process.exitCode = undefined;
  return { cli: jsonObjectSchema.parse(JSON.parse(stdout.join(''))), exitCode };
};

/** `malm` as the CLI prints it for organization A: with the server flags of this suite's commands. */
const printed = () =>
  `malm --api-origin ${fixture().origin} --profile default --org ${orgA} --allow-loopback-http`;

const createSecret = async (org: string, name: string, use: 'trial' | 'model' | 'sandbox') => {
  const { origin } = fixture();
  const id = uuid();
  const response = await fetch(`${origin}/v1/orgs/${org}/secrets`, {
    method: 'POST',
    headers: {
      authorization: org === orgB ? 'Bearer malm_synthetic-b' : headers.authorization,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      id,
      name,
      use,
      auth: { type: 'static' },
      destinations: use === 'trial' ? ['https://api.example.com'] : [],
      value: 'synthetic-sandbox-provider-key',
    }),
  });
  expect(response.status).toBe(201);
  return id;
};

test.skipIf(!dbUrl)('a fresh organization lists the local Docker selection', async () => {
  const { cli, exitCode } = await malm(['sandboxes', 'list']);
  expect(cli).toMatchObject({
    ok: true,
    data: { selection: { provider: 'docker', secret: null } },
  });
  const providers = sandboxSettingsSchema.parse(cli['data']).providers;
  expect(providers.find(({ name }) => name === 'docker')).toMatchObject({ ready: true });
  expect(providers.find(({ name }) => name === 'e2b')).toMatchObject({
    ready: false,
    secret: null,
  });
  expect(cli['next']).toContain(
    `Run ${printed()} sandboxes show <provider> to see what a provider needs, then ${printed()} sandboxes use <provider>.`,
  );
  expect(exitCode).toBeUndefined();
});

test.skipIf(!dbUrl)(
  'using a provider stores it with its sandbox secret, and Docker clears it',
  async () => {
    await createSecret(orgA, 'e2b-sandbox', 'sandbox');
    const chosen = await malm(['sandboxes', 'use', 'e2b', '--secret', 'e2b-sandbox']);
    expect(chosen.cli).toMatchObject({
      ok: true,
      data: { selection: { provider: 'e2b', secret: 'e2b-sandbox' } },
    });
    expect(chosen.cli['next']).toContain('e2b');

    const back = await malm(['sandboxes', 'use', 'docker']);
    expect(back.cli).toMatchObject({
      ok: true,
      data: { selection: { provider: 'docker', secret: null } },
    });
    expect(back.cli['next']).toContain(
      'Warning: The trial, review and analysis agents can read the model key delivered into the docker sandbox',
    );
  },
);

test.skipIf(!dbUrl)(
  'a secret that is not a sandbox secret is rejected with its own code',
  async () => {
    const before = await malm(['sandboxes', 'list']);
    await createSecret(orgA, 'trial-only', 'trial');
    const { cli } = await malm(['sandboxes', 'use', 'modal', '--secret', 'trial-only']);
    expect(cli['error']).toMatchObject({
      code: 'SANDBOX_SECRET_USE_INVALID',
      hint: 'Run malm sandboxes connect modal --wait.',
    });
    const after = await malm(['sandboxes', 'list']);
    expect(after.cli['data']).toStrictEqual(before.cli['data']);
  },
);

test.skipIf(!dbUrl)('local Docker with --secret is refused by the local API', async () => {
  const { cli } = await malm(['sandboxes', 'use', 'docker', '--secret', 'e2b-sandbox']);
  expect(cli['error']).toMatchObject({ code: 'SANDBOX_SECRET_UNEXPECTED' });
});

test.skipIf(!dbUrl)('an unknown provider is refused by the local API', async () => {
  const { cli } = await malm(['sandboxes', 'use', 'not-a-provider']);
  expect(cli['error']).toMatchObject({ code: 'SANDBOX_PROVIDER_UNKNOWN' });
});

test.skipIf(!dbUrl)('a disabled secret cannot be chosen', async () => {
  const secretId = await createSecret(orgA, 'e2b-disabled', 'sandbox');
  const { origin } = fixture();
  const deleted = await fetch(`${origin}/v1/orgs/${orgA}/secrets/${secretId}`, {
    method: 'DELETE',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ expected_revision: 1 }),
  });
  expect(deleted.status).toBe(200);
  const { cli } = await malm(['sandboxes', 'use', 'e2b', '--secret', 'e2b-disabled']);
  expect(cli['error']).toMatchObject({ code: 'SANDBOX_SECRET_DISABLED' });
});

test.skipIf(!dbUrl)('another organization cannot choose a secret by name', async () => {
  await createSecret(orgA, 'e2b-org-a', 'sandbox');
  await malm(['sandboxes', 'use', 'e2b', '--secret', 'e2b-org-a']);
  const other = await malm(
    ['sandboxes', 'use', 'e2b', '--secret', 'e2b-org-a'],
    'malm_synthetic-b',
  );
  expect(other.cli['error']).toMatchObject({ code: 'SECRET_NOT_FOUND' });
  const listed = await malm(['sandboxes', 'list'], 'malm_synthetic-b');
  expect(listed.cli).toMatchObject({
    data: { selection: { provider: 'docker', secret: null } },
  });
});

/** The organization saved `vercel` while an older version offered it. */
const saveRemovedSandbox = async () => {
  await fixture().db.execute(
    sql`INSERT INTO malm.sandbox_selections (org_id, provider) VALUES (${orgA}::uuid, 'vercel')
      ON CONFLICT (org_id) DO UPDATE SET provider = 'vercel', secret_id = NULL`,
  );
};

const offered = sandboxProviderNames.join('|');

test.skipIf(!dbUrl)(
  'a removed saved sandbox is listed, and using an offered one replaces it',
  async () => {
    await saveRemovedSandbox();
    const listed = await malm(['sandboxes', 'list']);
    expect(listed.cli).toMatchObject({ ok: true, data: { selection: { provider: 'vercel' } } });
    expect(sandboxSettingsSchema.parse(listed.cli['data']).providers).toHaveLength(
      sandboxProviderNames.length,
    );
    expect((await malm(['sandboxes', 'show', 'docker'])).cli).toMatchObject({ ok: true });

    const chosen = await malm(['sandboxes', 'use', 'docker']);
    expect(chosen.cli).toMatchObject({ ok: true, data: { selection: { provider: 'docker' } } });
  },
);

test.skipIf(!dbUrl)(
  'a removed saved sandbox fails every other use with the offered names',
  async () => {
    await saveRemovedSandbox();
    const expected = {
      status: 409,
      code: 'SANDBOX_PROVIDER_REFUSED',
      message: 'The saved sandbox vercel is no longer supported.',
      hint: `Run malm sandboxes use <${offered}>.`,
    };
    await expect(
      requireOfferedSandbox(fixture().db, { orgId: orgA, refused: [] }),
    ).rejects.toMatchObject(expected);
    await expect(readSandboxSelection(fixture().db, orgA)).rejects.toMatchObject(expected);
    // The saved row stays: nothing fell back to Docker.
    const rows = await fixture().db.execute(
      sql`SELECT provider FROM malm.sandbox_selections WHERE org_id = ${orgA}::uuid`,
    );
    expect(rows.rows).toStrictEqual([{ provider: 'vercel' }]);
  },
);

const putSandboxSecret = async (name: string, value: string) => {
  const { origin } = fixture();
  const response = await fetch(`${origin}/v1/orgs/${orgA}/secrets`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({
      id: uuid(),
      name,
      use: 'sandbox',
      auth: { type: 'static' },
      destinations: [],
      value,
    }),
  });
  expect(response.status).toBe(201);
};

test.skipIf(!dbUrl)('a blank or misshapen credential is refused without echoing it', async () => {
  const before = await malm(['sandboxes', 'list']);
  await putSandboxSecret('si-bad', '{"SI_API_KEY":"not-a-slashinfra-key"}');
  const shape = await malm(['sandboxes', 'use', 'slashinfra', '--secret', 'si-bad']);
  expect(shape.cli['error']).toMatchObject({ code: 'SANDBOX_SECRET_VALUE_INVALID' });
  expect(JSON.stringify(shape.cli)).toContain('SI_API_KEY must match ^si_');
  expect(JSON.stringify(shape.cli)).not.toContain('not-a-slashinfra-key');
  const unnamed = await malm(['sandboxes', 'use', 'slashinfra']);
  expect(unnamed.cli['error']).toMatchObject({ code: 'SANDBOX_NOT_READY' });
  expect(JSON.stringify(unnamed.cli)).toContain('wrong shape');
  expect(JSON.stringify(unnamed.cli)).toContain(
    `run ${printed()} secrets replace <name> --secret-stdin.`,
  );

  await putSandboxSecret('modal-blank', '{"MODAL_TOKEN_ID":" ","MODAL_TOKEN_SECRET":"  "}');
  const blank = await malm(['sandboxes', 'use', 'modal', '--secret', 'modal-blank']);
  expect(blank.cli['error']).toMatchObject({ code: 'SANDBOX_SECRET_VALUE_INVALID' });
  expect(JSON.stringify(blank.cli)).toContain('MODAL_TOKEN_ID is blank');
  const after = await malm(['sandboxes', 'list']);
  expect(sandboxSettingsSchema.parse(after.cli['data']).selection).toStrictEqual(
    sandboxSettingsSchema.parse(before.cli['data']).selection,
  );
});

test.skipIf(!dbUrl)('the one ready secret is used without --secret', async () => {
  await putSandboxSecret('si-ready', '{"SI_API_KEY":"si_abc.def"}');
  const chosen = await malm(['sandboxes', 'use', 'slashinfra']);
  expect(chosen.cli).toMatchObject({
    ok: true,
    data: { selection: { provider: 'slashinfra', secret: 'si-ready' } },
  });
  expect.assert(chosen.cli['next'] !== undefined);

  await putSandboxSecret('si-ready-two', '{"SI_API_KEY":"si_xyz.uvw"}');
  const several = await malm(['sandboxes', 'use', 'slashinfra']);
  expect(several.cli['error']).toMatchObject({ code: 'SANDBOX_SECRET_REQUIRED' });
  expect(JSON.stringify(several.cli)).toContain('si-ready, si-ready-two');
});

const rejection = JSON.stringify({ cause: { code: 'SANDBOX_PROVIDER_KEY_REJECTED' } });

/** A run as the controller leaves it: its trial's failure and sandbox, or a preparation refusal. */
const seedExecution = async (
  org: string,
  run: { status?: string; failure?: string; sandboxed?: boolean; preparation?: boolean },
) => {
  const { db } = fixture();
  const evaluation = uuid();
  const id = uuid();
  const { status = 'failed', failure = null, sandboxed = false, preparation = false } = run;
  await db.execute(sql`INSERT INTO malm.evaluations(id,org_id,config,inputs,created_by_kind,created_by_id)
    VALUES (${evaluation}::uuid,${org}::uuid,'{}','{}','api-key','key_test')`);
  await db.execute(sql`INSERT INTO malm.executions(id,org_id,evaluation_id,config,selection,status,created_by_kind,created_by_id)
    VALUES (${id}::uuid,${org}::uuid,${evaluation}::uuid,'{}','{}',${status},'api-key','key_test')`);
  if (preparation) {
    await db.execute(sql`INSERT INTO malm.execution_states(execution_id,org_id,action)
      VALUES (${id}::uuid,${org}::uuid,${JSON.stringify({ failure_cause: { code: 'SANDBOX_PROVIDER_KEY_REJECTED' } })}::jsonb)`);
    return;
  }
  await db.execute(sql`INSERT INTO malm.attempts(execution_id,trial_id,attempt,org_id,request_id,request_sha256,scenario_index,agent_index,repetition,status,sandbox,failure)
    VALUES (${id}::uuid,'trial',1,${org}::uuid,${uuid()}::uuid,${'a'.repeat(64)},0,0,1,${status},
      ${sandboxed ? '{}' : null}::jsonb,${failure}::jsonb)`);
};

const rejected = async () =>
  sandboxSettingsSchema.parse((await malm(['sandboxes', 'list'])).cli['data']).rejected;

test.skipIf(!dbUrl)('rejected follows the newest run since the key was saved', async () => {
  await seedExecution(orgA, { failure: rejection });
  const secretId = await createSecret(orgA, 'e2b-rejected', 'sandbox');
  await malm(['sandboxes', 'use', 'e2b', '--secret', 'e2b-rejected']);
  expect(await rejected()).toBe(false);

  await seedExecution(orgB, { failure: rejection });
  expect(await rejected()).toBe(false);

  await seedExecution(orgA, { failure: rejection });
  expect(await rejected()).toBe(true);
  await seedExecution(orgA, { status: 'cancelled' });
  await seedExecution(orgA, { status: 'queued' });
  expect(await rejected()).toBe(true);

  await seedExecution(orgA, { status: 'running', sandboxed: true, failure: rejection });
  expect(await rejected()).toBe(false);

  await seedExecution(orgA, { preparation: true });
  expect(await rejected()).toBe(true);

  const { origin } = fixture();
  const replaced = await fetch(`${origin}/v1/orgs/${orgA}/secrets/${secretId}`, {
    method: 'PUT',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ expected_revision: 1, value: 'synthetic-new-key' }),
  });
  expect(replaced.status).toBe(200);
  expect(await rejected()).toBe(false);
});

test.skipIf(!dbUrl)(
  'a sandbox secret the server cannot decrypt is reported as a key problem',
  async () => {
    const secretId = await createSecret(orgB, 'daytona-lost-key', 'sandbox');
    await fixture().db.execute(
      sql`UPDATE malm.secrets SET key_id = 'lost' WHERE id = ${secretId}::uuid`,
    );
    const listed = await malm(['sandboxes', 'list'], 'malm_synthetic-b');
    const providers = sandboxSettingsSchema.parse(listed.cli['data']).providers;
    expect(providers.find(({ name }) => name === 'e2b')).toMatchObject({
      ready: false,
      blocker: 'server_key_unavailable',
    });

    const used = await malm(['sandboxes', 'use', 'e2b'], 'malm_synthetic-b');
    expect(used.cli['error']).toMatchObject({ code: 'SANDBOX_NOT_READY' });
    expect(JSON.stringify(used.cli['error'])).toContain('secret encryption key file');
    expect(JSON.stringify(used.cli['error'])).toContain('secret-keys.json');
    expect(JSON.stringify([listed.cli, used.cli])).not.toContain('synthetic-sandbox-provider-key');
  },
);

/** What the execution preview says about this evaluation on the organization's sandbox. */
const previewBlockers = async (evaluationId: string) => {
  const tenant = tenantFor(fixture().runtime, {
    actor: { kind: 'api-key', id: 'synthetic-a' },
    org_id: orgA,
  });
  const preview = await tenant((client) =>
    previewExecution(
      client,
      { id: orgA, status: 'active' },
      { body: {}, evaluationId, refusedSandboxProviders: [] },
    ),
  );
  return preview.blockers;
};

test.skipIf(!dbUrl)(
  'environment.docker is refused on local Docker and Modal and accepted on E2B and SlashInfra',
  async () => {
    const evaluationId = uuid();
    const config = hostedEvalConfigSchema.parse({
      ...fixtureConfig,
      evaluation_id: evaluationId,
      source: { kind: 'npm', package: '@example/cli', version: '4.0.0' },
      interface: { kind: 'cli', command: 'example' },
      environment: { docker: true },
    });
    const created = await fetch(`${fixture().origin}/v1/orgs/${orgA}/evaluations`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ config }),
    });
    expect(created.status).toBe(201);
    const { id } = jsonObjectSchema.parse(await created.json());
    expect.assert(typeof id === 'string');
    const refusal = (provider: string) => ({
      code: 'SANDBOX_DOCKER_UNSUPPORTED',
      message: `The ${provider} sandbox cannot run Docker inside a trial. environment.docker works on e2b and slashinfra.`,
      hint: 'Run malm sandboxes use <e2b|slashinfra> --secret <name>, or remove environment.docker from eval.json.',
      fix: { command: 'malm sandboxes list', actor: 'agent' },
    });

    await malm(['sandboxes', 'use', 'docker']);
    expect(await previewBlockers(id)).toContainEqual(refusal('docker'));

    await putSandboxSecret('modal-docker', '{"MODAL_TOKEN_ID":"a","MODAL_TOKEN_SECRET":"b"}');
    await malm(['sandboxes', 'use', 'modal', '--secret', 'modal-docker']);
    expect(await previewBlockers(id)).toContainEqual(refusal('modal'));

    await putSandboxSecret('e2b-docker', 'synthetic-e2b-key');
    await putSandboxSecret('si-docker', '{"SI_API_KEY":"si_abc.def"}');
    for (const [provider, secret] of [
      ['e2b', 'e2b-docker'],
      ['slashinfra', 'si-docker'],
    ] as const) {
      await malm(['sandboxes', 'use', provider, '--secret', secret]);
      expect(await previewBlockers(id)).not.toContainEqual(
        expect.objectContaining({ code: 'SANDBOX_DOCKER_UNSUPPORTED' }),
      );
    }

    await fixture().db.execute(
      sql`UPDATE malm.secrets SET status = 'disabled' WHERE name = 'si-docker'`,
    );
    expect(await previewBlockers(id)).toContainEqual(
      expect.objectContaining({
        code: 'SANDBOX_SECRET_REQUIRED',
        fix: { command: 'malm sandboxes connect slashinfra --wait', actor: 'user' },
      }),
    );
  },
);
