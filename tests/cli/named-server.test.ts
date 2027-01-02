/**
 * #870, through the built CLI: local servers stand in for a hosted and a staging server.
 * Each child has a temporary HOME and no host name lookups.
 */
import { execFile } from 'node:child_process';
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { jsonObjectSchema, parseJson } from '@malm/contracts';
import { buildCliArtifact } from '../../apps/cli/build.ts';
import {
  readRememberedServer,
  rememberServer,
} from '../../apps/cli/src/api-client/remembered-server.ts';
import { assertCredentialStoreUsable } from '../../apps/cli/src/credentials/credentials.ts';
import { childOutputSchema } from './named-server.schema.ts';

const organization = '20000000-0000-4000-8000-000000000001';
const keyId = '20000000-0000-4000-8000-000000000002';
const missingKeyId = '20000000-0000-4000-8000-000000000003';
const sandboxes = {
  selection: { provider: 'docker', secret: null },
  rejected: false,
  providers: [
    {
      name: 'modal',
      credentials: [
        {
          name: 'MODAL_TOKEN_ID',
          description: 'Token.',
          createAt: 'https://modal.com',
          shape: null,
          required: true,
        },
      ],
      options: { secretNameMax: 64 },
      keepsKeyOut: false,
      capsLifetime: true,
      canFindAndDelete: true,
      runLive: null,
      ready: false,
      secret: null,
      blocker: 'secret_missing',
    },
  ],
};
const emptyPage = { items: [], next_cursor: null };
/** The reads that answer something else than who the key is, by the last word of their path. */
const answers: Record<string, unknown> = {
  'api-keys': emptyPage,
  secrets: emptyPage,
  evaluations: emptyPage,
  executions: emptyPage,
  sandbox: sandboxes,
};
const identity = {
  actor: { kind: 'api-key', id: 'fixture' },
  organization: { id: organization, name: 'Fixture', status: 'active' },
};
let scratch: string;
const servers: Server[] = [];

/** Answers who the key is and every DELETE; everything it was asked is in `requests`. */
const standIn = async () => {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    const url = request.url ?? '';
    requests.push(`${request.method ?? ''} ${url}`);
    response.setHeader('Content-Type', 'application/json');
    if (url.endsWith(missingKeyId)) {
      response.writeHead(404).end(
        JSON.stringify({
          error: {
            code: 'API_KEY_NOT_FOUND',
            message: 'No such key.',
            retryable: false,
            request_id: 'fixture-request',
          },
        }),
      );
      return;
    }
    if (request.method === 'DELETE') {
      response.writeHead(204).end();
      return;
    }
    const last = basename(new URL(url, 'http://127.0.0.1').pathname);
    response.end(JSON.stringify(answers[last] ?? identity));
  });
  servers.push(server);
  await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening));
  const address = server.address();
  expect.assert(address && typeof address !== 'string');
  return { origin: `http://127.0.0.1:${String(address.port)}`, requests };
};
let hosted: Awaited<ReturnType<typeof standIn>>;
let staging: typeof hosted;

/** Runs the built CLI with `home` as MALM_HOME. Nothing is inherited but PATH. */
const run = async (home: string, args: string[], env: Record<string, string> = {}) => {
  const preload = new URL('./fake-machine.preload.ts', import.meta.url).href;
  const done = await promisify(execFile)(
    process.execPath,
    ['--import', preload, join(scratch, 'cli/dist/index.js'), ...args],
    {
      cwd: join(scratch, 'project'),
      env: {
        PATH: process.env['PATH'],
        HOME: scratch,
        MALM_HOME: join(scratch, home),
        FIXTURE_KEY: 'fixture-only-key',
        ...env,
      },
    },
  ).catch((error: unknown) => error);
  return childOutputSchema.parse(done);
};
const malm = async (home: string, args: string[], env?: Record<string, string>) => {
  const { stdout } = await run(home, ['--json', ...args], env);
  return jsonObjectSchema.parse(parseJson(stdout.trim().split('\n').at(-1) ?? ''));
};
const login = (home: string, { origin }: typeof hosted) =>
  malm(home, [
    '--api-origin',
    origin,
    '--allow-loopback-http',
    'login',
    '--api-key-env',
    'FIXTURE_KEY',
  ]);
const logout = (home: string, ...options: string[]) => malm(home, [...options, 'logout']);
const remove = (home: string, id = keyId) => malm(home, ['api-keys', 'delete', id]);
const originRequired = { ok: false, error: { code: 'ORIGIN_REQUIRED' } };

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'malm-named-server-'));
  await buildCliArtifact(join(scratch, 'cli'));
  // Commands run in a project that is not the home directory, as `eval setup` requires.
  await mkdir(join(scratch, 'project'));
  await copyFile(
    join(import.meta.dirname, '../acceptance/canary/evals/claude-cli-npm/eval.json'),
    join(scratch, 'project/eval.json'),
  );
  hosted = await standIn();
  staging = await standIn();
}, 300_000);

afterAll(async () => {
  for (const server of servers) {
    server.close();
  }
  await rm(scratch, { recursive: true, force: true });
});

test('every login names its server', async () => {
  expect(await login('default', hosted)).toMatchObject({ ok: true, server: hosted.origin });
});

test('a fresh MALM_HOME refuses to write to the server of another home’s login', async () => {
  hosted.requests.length = 0;
  for (const args of [
    ['api-keys', 'delete', keyId],
    ['secrets', 'add', 'anthropic', '--use', 'model', '--from-env', 'FIXTURE_KEY'],
    ['eval', 'setup'],
    ['eval', 'execute', '--evaluation', keyId],
  ]) {
    expect(await malm('fresh', args), args.join(' ')).toMatchObject(originRequired);
  }
  expect(await malm('fresh', ['whoami'], { MALM_API_KEY: 'fixture-only-key' })).toMatchObject(
    originRequired,
  );
  expect(await malm('default', ['whoami'], { MALM_API_KEY: 'fixture-only-key' })).toMatchObject({
    error: { code: 'KEY_LOGIN_SERVER' },
  });
  expect(hosted.requests).toStrictEqual([]);
}, 300_000);

test('a write names the server it acted on, on success and on failure; a read does not', async () => {
  expect(await remove('default')).toMatchObject({ ok: true, server: hosted.origin });
  expect(await remove('default', missingKeyId)).toMatchObject({
    ok: false,
    server: hosted.origin,
  });
  expect((await malm('default', ['whoami']))['server']).toBeUndefined();

  const person = { FAKE_TTY: '1' };
  const succeeded = await run('default', ['api-keys', 'delete', keyId], person);
  expect(succeeded.stdout).toContain(`Server         ${hosted.origin}`);
  const failed = await run('default', ['api-keys', 'delete', missingKeyId], person);
  expect(failed['stderr']).toContain(`Server           ${hosted.origin}`);
}, 300_000);

/** Every `malm …` in an output that reaches a server, as the words after `malm`. */
const serverCommands = (output: unknown) => {
  const command =
    /malm ((?:--(?:api-origin|profile|org) \S+ |--allow-loopback-http )*)((?:login|whoami|api-keys|secrets|sandboxes|ai-providers|execution|eval (?:setup|execute|list|show))\b[^.,;"`]*)/gu;
  return [...JSON.stringify(output).matchAll(command)].map(([, flags = '', words = '']) => ({
    flags: flags.trim(),
    words,
  }));
};

test('printed commands reach the server of the command that printed them (#943)', async () => {
  await login('default', hosted);
  const profile = ['--profile', 'stage'];
  const loopback = '--allow-loopback-http';
  const selected = ['--api-origin', staging.origin, ...profile, loopback];
  await malm('default', [...selected, 'login', '--api-key-env', 'FIXTURE_KEY']);
  hosted.requests.length = 0;
  const server = `--api-origin ${staging.origin} --profile stage`;
  const signedIn = `${server} --org ${organization} ${loopback}`;
  const chosen = `${server} ${loopback}`;
  const wrong: Record<string, unknown> = {};
  const check = async (args: readonly string[], flags: string) => {
    const printed = serverCommands(await malm('default', [...selected, ...args]));
    if (printed.length === 0 || printed.some((command) => command.flags !== flags)) {
      wrong[args.join(' ')] = printed;
    }
  };
  const cases = [
    [['whoami'], signedIn],
    [['api-keys', 'list'], signedIn],
    [['api-keys', 'delete', keyId], signedIn],
    [['secrets', 'list'], signedIn],
    [['sandboxes', 'list'], signedIn],
    [['sandboxes', 'show', 'modal'], signedIn],
    [['sandboxes', 'show', 'nope'], signedIn],
    [['sandboxes', 'use', 'modal'], signedIn],
    [['eval', 'list'], chosen],
    [['execution', 'list'], chosen],
    [['execution', 'publish', keyId], chosen],
    [['execution', 'cancel', keyId], signedIn],
    [['format', '--check'], chosen],
    [['whoam'], chosen],
    [['eval', 'setup', '--help'], chosen],
    [['eval', 'execute', '--help'], chosen],
    [['secrets', 'add', '--help'], chosen],
    [['sandboxes', 'connect', 'docker'], chosen],
  ] as const;
  // Four at a time: each one starts a Node process.
  await Promise.all(
    [0, 1, 2, 3].map(async (lane) => {
      for (const [args, flags] of cases.filter((_, index) => index % 4 === lane)) {
        await check(args, flags);
      }
    }),
  );
  await check(['logout'], chosen);
  expect(wrong).toStrictEqual({});

  // Word for word, a printed command acts on the second server, not on the default one.
  await malm('default', [...selected, 'login', '--api-key-env', 'FIXTURE_KEY']);
  const [next] = serverCommands(await malm('default', [...selected, 'api-keys', 'delete', keyId]));
  expect.assert(next);
  staging.requests.length = 0;
  const followed = next.words.split(' to ')[0] ?? '';
  await malm('default', `${next.flags} ${followed}`.trim().split(' '));
  expect(staging.requests).toContain(`GET /v1/orgs/${organization}/api-keys`);
  expect(hosted.requests).toStrictEqual([]);
}, 300_000);

test('a printed command never repeats an unusable address, and keeps the other valid flags', async () => {
  const password = 'made-up-password';
  const unusable = ['--api-origin', `https://user:${password}@b.example`, '--profile', 'stage'];
  // An earlier setup added the Skills here; without them a terminal also shows the Skills hint.
  for (const folder of ['.agents', '.claude', '.malm']) {
    await rm(join(scratch, 'project', folder), { recursive: true, force: true });
  }
  const cases: [string[], string][] = [
    [['format', '--check'], 'malm --profile stage eval setup --config <file>'],
    [['whoam'], 'malm --profile stage whoami'],
    [['secrets', 'add', '--help'], 'malm --profile stage secrets'],
    [['eval', 'setup', '--help'], 'malm --profile stage eval execute'],
    [['eval', 'execute', '--help'], 'malm --profile stage secrets add'],
    [['sandboxes', 'connect', 'docker'], 'malm --profile stage sandboxes use docker'],
    [['execution', 'publish', keyId], `malm --profile stage execution publish ${keyId} --yes`],
  ];
  const check = ({ stdout, stderr }: Awaited<ReturnType<typeof run>>, printed: string) => {
    // A terminal message is wrapped and has a bar before each line.
    const output = `${stdout}${String(stderr)}`.replaceAll(/[\s│]+/gu, ' ');
    expect.soft(output, printed).not.toContain(password);
    expect.soft(output, printed).toContain(printed);
  };
  for (const [args, printed] of cases) {
    check(await run('default', ['--json', ...unusable, ...args]), printed);
  }
  check(
    await run('default', [...unusable, 'format', '--check'], { FAKE_TTY: '1' }),
    'malm --profile stage eval setup --config ./eval.json adds them',
  );

  // One invalid flag does not drop the valid ones.
  const server = ['--api-origin', 'https://b.example'];
  for (const [flag, value] of [
    ['--org', 'nope'],
    ['--profile', '!'],
  ] as const) {
    expect(await malm('default', [...server, flag, value, 'whoam'])).toMatchObject({
      error: {
        code: 'INVALID_ARGUMENTS',
        details: { next_action: { argv: ['malm', ...server, 'whoami'] } },
      },
    });
  }
}, 300_000);

test('a reused home keeps its own server after another home signs in elsewhere', async () => {
  await login('test', staging);
  await login('default', hosted);
  hosted.requests.length = 0;
  expect(await remove('test')).toMatchObject({ ok: true, server: staging.origin });
  expect(hosted.requests).toStrictEqual([]);

  // Logout elsewhere, even naming the other home's server, leaves this home's record.
  await logout('default', '--api-origin', staging.origin, '--allow-loopback-http');
  expect(await malm('test', ['whoami'])).toMatchObject({
    ok: true,
    data: { origin: staging.origin },
  });
  expect(await remove('default')).toMatchObject({ server: hosted.origin });

  // Logout here clears it.
  await logout('test');
  expect(await remove('test')).toMatchObject(originRequired);
}, 300_000);

test('the login is one private file, gone at logout and refused when others can read it', async () => {
  await login('file', hosted);
  const folder = join(scratch, 'file/credentials');
  const file = join(folder, 'logins.json');
  expect((await stat(folder)).mode & 0o777).toBe(0o700);
  expect((await stat(file)).mode & 0o777).toBe(0o600);

  await chmod(file, 0o644);
  expect(await malm('file', ['whoami'])).toMatchObject({
    ok: false,
    error: { code: 'CREDENTIAL_STORE_UNAVAILABLE', hint: `Run chmod 600 '${file}', then retry.` },
  });
  await chmod(file, 0o600);
  expect(await malm('file', ['whoami'])).toMatchObject({ ok: true });

  expect(await logout('file')).toMatchObject({ ok: true, data: { signed_out: true } });
  await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
}, 300_000);

test('the sign-in folder is made private before a write, and a link is refused', async () => {
  const folder = join(scratch, 'loose/credentials');
  await mkdir(folder, { recursive: true });
  await chmod(folder, 0o777);
  expect(await login('loose', hosted)).toMatchObject({ ok: true });
  expect((await stat(folder)).mode & 0o777).toBe(0o700);

  const elsewhere = join(scratch, 'elsewhere');
  await mkdir(elsewhere);
  await chmod(elsewhere, 0o777);
  await mkdir(join(scratch, 'linked'));
  await symlink(elsewhere, join(scratch, 'linked/credentials'));
  expect(await login('linked', hosted)).toMatchObject({
    ok: false,
    error: { code: 'CREDENTIAL_STORE_UNAVAILABLE' },
  });
  expect(await readdir(elsewhere)).toStrictEqual([]);

  // A linked file is named as one: chmod would follow the link and fix nothing.
  await login('filelink', hosted);
  const file = join(scratch, 'filelink/credentials/logins.json');
  await rename(file, `${file}.real`);
  await symlink(`${file}.real`, file);
  expect(await malm('filelink', ['whoami'])).toMatchObject({
    ok: false,
    error: {
      code: 'CREDENTIAL_STORE_UNAVAILABLE',
      hint: `Delete the link '${file}', then run malm login.`,
    },
  });
}, 300_000);

test('logins made at the same time are all kept', async () => {
  const profiles = ['a', 'b', 'c', 'd'];
  const signIn = (profile: string) =>
    malm('race', [
      '--api-origin',
      hosted.origin,
      '--allow-loopback-http',
      '--profile',
      profile,
      'login',
      '--api-key-env',
      'FIXTURE_KEY',
    ]);
  await Promise.all(profiles.map(signIn));
  for (const profile of profiles) {
    expect(await malm('race', ['--profile', profile, 'whoami'])).toMatchObject({ ok: true });
  }
}, 300_000);

// Separate processes rarely overlap; calls in one process always do, so these fail without the lock.
test('server records and browser-login checks made at the same time do not collide', async () => {
  vi.stubEnv('MALM_HOME', join(scratch, 'forced'));
  const profiles = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  await Promise.all(profiles.map((profile) => rememberServer(profile, hosted.origin)));
  for (const profile of profiles) {
    expect(await readRememberedServer(profile), profile).toMatchObject({ origin: hosted.origin });
  }
  for (let round = 0; round < 20; round += 1) {
    await Promise.all(profiles.map(() => assertCredentialStoreUsable()));
  }
  vi.unstubAllEnvs();
});

test('a local server login works with a read-only sign-in folder', async () => {
  const home = join(scratch, 'readonly');
  const folder = join(home, 'credentials');
  await mkdir(join(home, 'server'), { recursive: true });
  await writeFile(
    join(home, 'server/state.json'),
    JSON.stringify({
      schema_version: 2,
      runtime: 'compose',
      status: 'ready',
      port: Number(new URL(hosted.origin).port),
      origin: hosted.origin,
      profile: 'local',
    }),
  );
  await mkdir(folder, { mode: 0o500 });
  expect(await login('readonly', hosted)).toMatchObject({ ok: true });
  await chmod(folder, 0o700);
}, 300_000);
