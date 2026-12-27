import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { jsonObjectSchema, parseJson } from '@malm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  blockedSchema,
  modelsEnvelopeSchema,
  olderAddressSchema,
  previewSchema,
} from './agent-shape.schema.ts';
import { buildServers } from '../../apps/api/src/server.ts';
import { unusedBuiltIn } from '../../apps/api/src/auth/built-in/unused.fixture.ts';
import { secretCipher } from '../../apps/api/src/secrets/encryption.ts';
import { dbUrl, openDisposablePostgres, runCli } from '../support/disposable-postgres.fixture.ts';
import { startFakeS3 } from '../support/object-storage.fixture.ts';
import { savePlanLogin } from '../support/plan-login.fixture.ts';
import { enrollOrganization } from '../support/organizations.fixture.ts';

const key = (key_env: string) => ({ kind: 'api-key', key_env });
const claude = {
  harness: 'claude',
  model: 'anthropic/claude-sonnet-5-6',
  auth: key('ANTHROPIC_API_KEY'),
};
const codex = { harness: 'codex', model: 'openai/gpt-5.5', auth: key('OPENAI_API_KEY') };
const opencode = {
  harness: 'opencode',
  model: 'zai/glm-5',
  host: 'opencode-go',
  auth: { kind: 'opencode-go-plan' },
};

describe.skipIf(!dbUrl)('an eval that names a harness, model, host and auth', () => {
  const org = randomUUID();
  let database: Awaited<ReturnType<typeof openDisposablePostgres>>;
  let servers: Awaited<ReturnType<typeof buildServers>>;
  let storage: Awaited<ReturnType<typeof startFakeS3>>;
  let origin: string;
  let directory: string;

  const cli = (args: string[], extra: Record<string, string> = {}) =>
    runCli(origin, args, {
      env: {
        ...extra,
        PATH: process.env['PATH'],
        HOME: directory,
        MALM_HOME: directory,
        MALM_API_KEY: 'malm_key',
      },
      cwd: join(directory, 'project'),
    });

  const writeEval = async (agent: { auth: { kind: string; key_env?: string | undefined } }) => {
    const smoke = jsonObjectSchema.parse(
      parseJson(await readFile('tests/support/context7-smoke.json', 'utf8')),
    );
    // A plan agent declares no env entry; a key agent declares its key_env.
    const { key_env: name } = agent.auth;
    const config = {
      ...smoke,
      agents: { trials: [agent] },
      env: name ? { [name]: { kind: 'env', from_env: name } } : {},
    };
    await writeFile(join(directory, 'project', 'eval.json'), JSON.stringify(config));
  };

  beforeAll(async () => {
    database = await openDisposablePostgres('agent_shape');
    storage = await startFakeS3('agent-shape');
    await enrollOrganization(database.admin, org, 'Shape');
    servers = await buildServers({
      storage: { store: storage.store, bucket: 'agent-shape' },
      ...unusedBuiltIn,
      // No Claude browser sign-in, as on a default server.
      secrets: secretCipher({ active: 'test', keys: { test: 'ab'.repeat(32) } }),
      secretRedirectUri: 'https://api.example.com/v1/secrets/oauth/callback',
      pool: await database.connect('malm_api'),
      verifyBuiltInApiKey: () =>
        Promise.resolve({ actor: { kind: 'api-key', id: 'fixture-key' }, org_id: org }),
      // A fixed list, so the test never reads the public one. opencode-go stays unlisted.
      servedModels: () =>
        Promise.resolve(
          new Map([
            ['anthropic', ['claude-haiku-5-5', 'claude-sonnet-5-6']],
            ['openai', ['gpt-5.5']],
          ]),
        ),
    });
    origin = await servers.publicApi.listen({ host: '127.0.0.1', port: 0 });
    directory = await mkdtemp(join(tmpdir(), 'malm-agent-shape-'));
    await mkdir(join(directory, 'project'));
  }, 120000);

  afterAll(async () => {
    await servers.publicApi.close();
    await servers.privateApi.close();
    await servers.telemetry.shutdown();
    await storage.close();
    await database.close();
    await rm(directory, { recursive: true, force: true });
  });

  const save = async (config: object) => {
    const smoke = jsonObjectSchema.parse(
      parseJson(await readFile('tests/support/context7-smoke.json', 'utf8')),
    );
    await writeFile(
      join(directory, 'project', 'eval.json'),
      JSON.stringify({ ...smoke, ...config }),
    );
    const setup = await cli(['eval', 'setup']);
    expect(setup.code, setup.stdout).toBe(0);
    const data = jsonObjectSchema.parse(jsonObjectSchema.parse(parseJson(setup.stdout))['data']);
    return JSON.stringify(data['evaluation_id']).slice(1, -1);
  };

  const failure = (stdout: string) =>
    jsonObjectSchema.parse(jsonObjectSchema.parse(parseJson(stdout))['error']);

  test('the preview lists every blocker at once, each with a fix, and the trial count', async () => {
    const id = await save({
      agents: {
        trials: [
          { ...claude, model: 'anthropic/claude-nope', auth: { kind: 'claude-plan' } },
          codex,
          opencode,
        ],
      },
      env: {
        OPENAI_API_KEY: { kind: 'env', from_env: 'OPENAI_API_KEY' },
        PRODUCT_TOKEN: { kind: 'env', from_env: 'PRODUCT_TOKEN' },
      },
    });
    const preview = await cli(['eval', 'execute', '--evaluation', id, '--dry-run']);
    expect(preview.code).not.toBe(0);
    const error = failure(preview.stdout);
    expect(error['code']).toBe('EXECUTION_BLOCKED');
    const { blockers, trial_count, models_not_checked } = blockedSchema.parse(error['details']);
    expect({
      trial_count,
      models_not_checked,
      blockers: blockers.map(({ code, fix }) => [code, fix.actor]),
    }).toStrictEqual({
      trial_count: 3,
      models_not_checked: ['opencode-go/glm-5'],
      blockers: [
        ['EXECUTION_MODEL_UNKNOWN', 'agent'],
        ['TRIAL_PLAN_SECRET_MISSING', 'user'],
        ['TRIAL_PLAN_SECRET_MISSING', 'agent'],
        ['SANDBOX_MODEL_SECRET_MISSING', 'user'],
        ['SECRET_REFERENCE_UNAVAILABLE', 'user'],
      ],
    });
    expect(blockers[0]?.message).toContain('claude-sonnet-5-6');
    // Each fix that needs the person is a connect command, never one that takes the value here.
    expect(
      blockers.slice(3).map(({ fix }) => fix.command.replace(/^.*--allow-loopback-http /u, '')),
    ).toStrictEqual(['ai-providers connect openai --wait', 'secrets connect product-token --wait']);

    // The real submit refuses the unknown model too.
    const submit = await cli(['eval', 'execute', '--evaluation', id]);
    expect(submit.code).not.toBe(0);
    expect(submit.stdout).toContain('does not serve');
  }, 60000);

  test('an agent can list the served models before writing eval.json', async () => {
    const listed = await cli(['ai-providers', 'models']);
    expect(listed.code, listed.stdout).toBe(0);
    const { data } = modelsEnvelopeSchema.parse(parseJson(listed.stdout));
    expect(data.hosts.filter((host) => host.listed).map((host) => host.host)).toStrictEqual([
      'anthropic',
      'openai',
    ]);
  });

  test('a plan login that needs a new sign-in blocks the preview and the run', async () => {
    await savePlanLogin(database.admin, org, 'chatgpt-plan');
    await database.admin.execute(
      sql`UPDATE malm.secrets SET sign_in_required_at=now() WHERE org_id=${org}::uuid AND name='chatgpt-plan'`,
    );
    const id = await save({
      agents: { trials: [{ ...codex, auth: { kind: 'chatgpt-plan' } }] },
      env: {},
    });

    const preview = await cli(['eval', 'execute', '--evaluation', id, '--dry-run']);
    const { blockers } = blockedSchema.parse(failure(preview.stdout)['details']);
    expect(blockers.map(({ code, message, fix }) => [code, message, fix.actor])).toStrictEqual([
      [
        'PLAN_SIGN_IN_REQUIRED',
        'The ChatGPT plan login needs a new sign-in: it was refused or could not renew.',
        'user',
      ],
    ]);
    expect(blockers[0]?.fix.command).toContain('ai-providers connect openai --wait');

    const submit = await cli(['eval', 'execute', '--evaluation', id]);
    expect(submit.code).not.toBe(0);
    expect(submit.stdout).toContain('needs a new sign-in');
  }, 60000);

  test('the command printed for a dead Claude plan login works on a default server', async () => {
    const token = { CLAUDE_CODE_OAUTH_TOKEN: `sk-ant-oat01-${'a'.repeat(80)}` };
    const saved = await cli(['ai-providers', 'add', 'claude-plan', '--from-env'], token);
    expect(saved.code, saved.stdout).toBe(0);
    await database.admin.execute(
      sql`UPDATE malm.secrets SET sign_in_required_at=now() WHERE org_id=${org}::uuid AND name='claude-plan'`,
    );
    const id = await save({
      agents: { trials: [{ ...claude, auth: { kind: 'claude-plan' } }] },
      env: {},
    });
    const blockers = async () => {
      const preview = await cli(['eval', 'execute', '--evaluation', id, '--dry-run']);
      const error = jsonObjectSchema.safeParse(
        jsonObjectSchema.parse(parseJson(preview.stdout))['error'],
      );
      return error.success ? blockedSchema.parse(error.data['details']).blockers : [];
    };

    const [blocker] = await blockers();
    expect(blocker?.code).toBe('PLAN_SIGN_IN_REQUIRED');
    const command = blocker?.fix.command.replace(/^.*--allow-loopback-http /u, '') ?? '';
    // An agent has no terminal, so `add` takes the token from the environment here.
    const fromEnv = command.includes(' add ') ? ['--from-env'] : [];
    const run = await cli([...command.split(' '), ...fromEnv], token);
    expect(run.code, run.stdout).toBe(0);
    expect((await blockers()).map(({ code }) => code)).not.toContain('PLAN_SIGN_IN_REQUIRED');
  }, 60000);

  test('the preview reply of a 0.8.0 server is still a readable refusal', async () => {
    const id = await save({
      agents: { trials: [codex] },
      env: { OPENAI_API_KEY: { kind: 'env', from_env: 'OPENAI_API_KEY' } },
    });
    // This server's reply without the fields 0.8.0 does not send.
    const older = createServer((request, response) => {
      void (async () => {
        const chunks = await request.toArray();
        const upstream = await fetch(`${origin}${String(request.url)}`, {
          method: request.method ?? 'GET',
          headers: {
            authorization: String(request.headers.authorization),
            'content-type': 'application/json',
          },
          ...(chunks.length ? { body: Buffer.concat(chunks) } : {}),
        });
        let body = await upstream.text();
        if (request.url?.endsWith('/executions/preview')) {
          const preview = previewSchema.parse(parseJson(body));
          // `undefined` fields are left out of the reply.
          body = JSON.stringify({
            ...preview,
            models_not_checked: undefined,
            blockers: preview.blockers.map((blocker) => ({ ...blocker, fix: undefined })),
          });
        }
        response.writeHead(upstream.status, { 'content-type': 'application/json' }).end(body);
      })();
    });
    await new Promise<void>((resolve) => older.listen(0, '127.0.0.1', resolve));
    const { port } = olderAddressSchema.parse(older.address());
    const preview = await runCli(
      `http://127.0.0.1:${String(port)}`,
      ['eval', 'execute', '--evaluation', id, '--dry-run'],
      {
        env: {
          PATH: process.env['PATH'],
          HOME: directory,
          MALM_HOME: directory,
          MALM_API_KEY: 'malm_key',
        },
        cwd: join(directory, 'project'),
      },
    );
    older.close();
    expect(failure(preview.stdout)).toMatchObject({ code: 'EXECUTION_BLOCKED' });
    expect(failure(preview.stdout)['message']).toContain('secrets add openai');
  }, 60000);

  test('a variable with no letters still gets a secret name to connect', async () => {
    const id = await save({
      agents: { trials: [codex] },
      env: {
        OPENAI_API_KEY: { kind: 'env', from_env: 'OPENAI_API_KEY' },
        _: { kind: 'env', from_env: '_' },
      },
    });
    const preview = await cli(['eval', 'execute', '--evaluation', id, '--dry-run']);
    const { blockers } = blockedSchema.parse(failure(preview.stdout)['details']);
    expect(blockers.map(({ fix }) => fix.command).join('\n')).toContain(
      'secrets connect trial-secret --wait',
    );
  }, 60000);

  test('a provider that holds only a plan login is given its key by command', async () => {
    const id = await save({
      agents: { trials: [codex] },
      env: { OPENAI_API_KEY: { kind: 'env', from_env: 'OPENAI_API_KEY' } },
    });
    const preview = await cli(['eval', 'execute', '--evaluation', id, '--dry-run']);
    const { blockers } = blockedSchema.parse(failure(preview.stdout)['details']);
    // Connect would report the provider as connected already.
    expect(blockers.map(({ fix }) => fix.command)).toStrictEqual([
      expect.stringContaining('secrets add openai --use model'),
    ]);
  }, 60000);

  // The preview names each credential the server lacks, named after the host.
  test.each([
    { agent: claude, asks: 'no active model secret named \\"anthropic\\"' },
    { agent: codex, asks: 'no active model secret named \\"openai\\"' },
    { agent: opencode, asks: 'OpenCode Go plan login' },
  ])(
    '$agent.harness validates, syncs and previews',
    async ({ agent, asks }) => {
      await writeEval(agent);
      expect(await cli(['format', 'eval.json', '--check'])).toMatchObject({ code: 0 });
      const setup = await cli(['eval', 'setup']);
      expect(setup.code, setup.stdout).toBe(0);
      const data = jsonObjectSchema.parse(jsonObjectSchema.parse(parseJson(setup.stdout))['data']);
      const preview = await cli([
        'eval',
        'execute',
        '--evaluation',
        JSON.stringify(data['evaluation_id']).slice(1, -1),
        '--dry-run',
      ]);
      expect(preview.stdout).toContain(asks);
    },
    60000,
  );

  test.each([
    {
      name: 'a harness that cannot run the lab',
      agent: { harness: 'claude', model: 'openai/gpt-5.5', auth: key('ANTHROPIC_API_KEY') },
      shows: 'Claude Code runs anthropic/... models only',
    },
    {
      name: 'an auth the harness cannot use',
      agent: { harness: 'codex', model: 'openai/gpt-5.5', auth: { kind: 'claude-plan' } },
      shows: 'chatgpt-plan',
    },
    {
      name: 'the old shape',
      agent: { kind: 'claude', model: 'claude-sonnet-5-5', auth: key('ANTHROPIC_API_KEY') },
      shows: 'Write each agent as',
    },
  ])('refuses $name and shows what is allowed', async ({ agent, shows }) => {
    await writeEval(agent);
    const refused = await cli(['format', 'eval.json', '--check']);
    expect(refused.code).not.toBe(0);
    expect(refused.stdout + refused.stderr).toContain(shows);
  });
});
