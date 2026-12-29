/**
 * An agent follows every `next_action` on a local server, through the built CLI, until the
 * eval is saved. No model login is asked for first. The server record stands in
 * for `malm server up`: it names the suite's real API.
 */
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, onTestFinished, test } from 'vitest';
import { jsonObjectSchema, parseJson } from '@malm/contracts';
import { buildCliArtifact } from '../../apps/cli/build.ts';
import { childOutputSchema } from '../cli/named-server.schema.ts';
import { buildServers } from '../../apps/api/src/server.ts';
import { unusedBuiltIn } from '../../apps/api/src/auth/built-in/unused.fixture.ts';
import { secretCipher } from '../../apps/api/src/secrets/encryption.ts';
import { dbUrl, openDisposablePostgres } from '../support/disposable-postgres.fixture.ts';
import { startFakeS3 } from '../support/object-storage.fixture.ts';
import { enrollOrganization } from '../support/organizations.fixture.ts';

const org = '70000000-0000-4000-8000-000000000003';
const bucket = 'onboarding-inputs';

/** The real API with secrets and storage, as a local server has them. */
const startApi = async () => {
  const database = await openDisposablePostgres('onboarding');
  onTestFinished(database.close);
  await enrollOrganization(database.admin, org, 'Onboarding');
  const storage = await startFakeS3(bucket);
  onTestFinished(storage.close);
  const servers = await buildServers({
    ...unusedBuiltIn,
    pool: await database.connect('malm_api'),
    storage: { store: storage.store, bucket },
    secrets: secretCipher({ active: 'test', keys: { test: 'ab'.repeat(32) } }),
    verifyBuiltInApiKey: () =>
      Promise.resolve({ actor: { kind: 'api-key', id: 'key_onboarding' }, org_id: org }),
  });
  onTestFinished(async () => {
    await Promise.all([servers.publicApi.close(), servers.privateApi.close()]);
    await servers.telemetry.shutdown();
  });
  return servers.publicApi.listen({ host: '127.0.0.1', port: 0 });
};

test.skipIf(!dbUrl)(
  'following next_action from no server to a saved eval never repeats a step',
  async () => {
    const origin = await startApi();
    const scratch = await mkdtemp(join(tmpdir(), 'malm-onboarding-'));
    onTestFinished(() => rm(scratch, { recursive: true, force: true }));
    const project = join(scratch, 'project');
    const home = join(scratch, 'home');
    await mkdir(project);
    await buildCliArtifact(join(scratch, 'cli'));

    const malm = async (args: string[], env: NodeJS.ProcessEnv = {}) => {
      const done = await promisify(execFile)(
        process.execPath,
        [
          '--import',
          new URL('../cli/fake-machine.preload.ts', import.meta.url).href,
          join(scratch, 'cli/dist/index.js'),
          '--json',
          ...args,
        ],
        {
          cwd: project,
          env: {
            PATH: '',
            HOME: scratch,
            MALM_HOME: home,
            ...env,
          },
        },
      ).catch((error: unknown) => error);
      const { stdout } = childOutputSchema.parse(done);
      return jsonObjectSchema.parse(parseJson(stdout.trim().split('\n').at(-1) ?? ''));
    };
    const dataOf = (result: Record<string, unknown>) => jsonObjectSchema.parse(result['data']);
    const argvOf = (action: unknown) => {
      const { argv } = jsonObjectSchema.parse(action);
      expect.assert(Array.isArray(argv));
      return argv.slice(1).map(String);
    };
    /** The command words, without global options and their values. */
    const words = (argv: string[]) =>
      argv
        .filter(
          (word, index) =>
            !word.startsWith('-') &&
            !/^--(api-origin|profile|org|config)$/u.test(argv[index - 1] ?? ''),
        )
        .join(' ');
    const status = async () => dataOf(await malm(['status']));
    const signInTalk = /MALM_API_KEY|browser|[Vv]erify access|access is verified/u;

    // Fresh install: the server comes first, and which one is the user's choice.
    const fresh = await malm(['status']);
    expect(dataOf(fresh)['next_action']).toBeNull();
    expect(fresh['next']).toMatch(/malm login --api-origin <origin>.*malm server up/u);
    await mkdir(join(home, 'server'), { recursive: true });
    await writeFile(
      join(home, 'server', 'state.json'),
      JSON.stringify({
        schema_version: 2,
        runtime: 'compose',
        status: 'ready',
        port: Number(new URL(origin).port),
        origin,
        profile: 'local',
      }),
    );
    await writeFile(join(home, 'server', 'api-key'), 'malm_synthetic-a\n');

    // No login saved yet: nothing to add before the plan names what is needed.
    const before = await malm(['status']);
    expect(words(argvOf(dataOf(before)['next_action']))).toBe('eval setup');
    expect(before['next']).toContain('nothing to add until the plan names what is needed');
    expect(before['next']).not.toContain('<provider>');
    expect(before['next']).not.toContain('malm status');
    expect(JSON.stringify(before)).not.toMatch(signInTalk);
    await malm(['ai-providers', 'add', 'claude-plan', '--from-env'], {
      // A placeholder in the token's shape; no real login is read.
      CLAUDE_CODE_OAUTH_TOKEN: `sk-ant-oat01-${'placeholder'.repeat(8)}`,
    });

    const init = await status();
    expect(words(argvOf(init['next_action']))).toBe('eval setup');
    const drafted = await malm(argvOf(init['next_action']));
    expect(dataOf(drafted)['next_action']).toBeNull();
    expect(JSON.stringify(drafted)).not.toMatch(signInTalk);
    expect(drafted['next']).toContain('--interface cli|mcp-stdio|mcp-http|plugin');

    // The agent writes its own eval in place of the placeholders.
    const config = join(project, 'eval.json');
    const draft = await readFile(config, 'utf8');
    await writeFile(
      config,
      draft.replace('Replace this prompt', 'Do').replace('"your-tool"', '"search"'),
    );
    const ready = await malm(['status']);
    expect(JSON.stringify(ready)).not.toMatch(signInTalk);
    const save = argvOf(dataOf(ready)['next_action']);
    expect(words(save)).toBe('eval setup');
    expect(await malm(save)).toMatchObject({ ok: true });

    const saved = await status();
    expect(saved).toMatchObject({
      last_synchronization: { matches_local_configuration: true },
      next_action: null,
    });
  },
  120_000,
);
