import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, onTestFinished, test, vi } from 'vitest';
import { savePlanLogin } from '../support/plan-login.fixture.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import { openedSchema } from './connect.schema.ts';
import { fixture, headers, orgA, useSecretSuite } from './secret-suite.fixture.ts';

useSecretSuite();

const value = 'sk-synthetic-connect-value-never-printed';
const cli = fileURLToPath(new URL('../../apps/cli/dist/index.js', import.meta.url));
let home = '';

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), 'malm-connect-'));
});
afterAll(() => rm(home, { recursive: true, force: true }));

/** One run of the built CLI, as an agent sees it: every stdout line, the envelope last. */
const malm = (...argv: string[]) => run({ home, path: process.env['PATH'] }, argv);

const run = ({ home, path }: { home: string; path: string | undefined }, argv: string[]) => {
  let printed = '';
  const child = spawn(process.execPath, [cli, '--json', ...argv], {
    env: {
      PATH: path,
      HOME: home,
      MALM_HOME: home,
      MALM_API_ORIGIN: fixture().origin,
      MALM_API_KEY: headers.authorization.replace('Bearer ', ''),
    },
  });
  child.stdout.on('data', (chunk) => {
    printed += String(chunk);
  });
  let logged = '';
  child.stderr.on('data', (chunk) => {
    logged += String(chunk);
  });
  const ended = new Promise<number | null>((resolve) => {
    child.on('close', resolve);
  }).then((exitCode) => {
    expect(printed).not.toContain(value);
    const lines = printed
      .trim()
      .split('\n')
      .map((line): unknown => JSON.parse(line));
    return { exitCode, lines, envelope: lines.at(-1) };
  });
  return { ended, printed: () => printed, errors: () => logged, kill: child.kill.bind(child) };
};

/** What the web dialogs do: the person's own save, never through the CLI. */
const personSaves = async (name: string, use: 'model' | 'sandbox' | 'trial', saved = value) => {
  const response = await fixture().servers.publicApi.inject({
    method: 'POST',
    url: `/v1/orgs/${orgA}/secrets`,
    headers,
    payload: {
      name,
      use,
      auth: { type: 'static' },
      destinations: use === 'trial' ? ['https://api.example.com'] : [],
      value: saved,
    },
  });
  expect(response.statusCode).toBe(201);
};

const personChoosesSandbox = async (provider: string, secret: string) => {
  const response = await fixture().servers.publicApi.inject({
    method: 'PUT',
    url: `/v1/orgs/${orgA}/sandbox`,
    headers,
    payload: { provider, secret },
  });
  expect(response.statusCode).toBe(200);
};

const handOffs = [
  {
    command: ['ai-providers', 'connect', 'openai'],
    kind: 'ai-provider',
    name: 'openai',
    page: '/settings/ai-providers?connect=openai',
    person: () => personSaves('openai', 'model'),
  },
  {
    command: ['sandboxes', 'connect', 'e2b'],
    kind: 'sandbox',
    name: 'e2b',
    page: '/settings/sandboxes?connect=e2b',
    person: async () => {
      await personSaves('e2b', 'sandbox');
      await personChoosesSandbox('e2b', 'e2b');
    },
  },
  {
    command: ['secrets', 'connect', 'example-api'],
    kind: 'secret',
    name: 'example-api',
    page: '/settings/secrets?add=example-api',
    person: () => personSaves('example-api', 'trial'),
  },
];

test.skipIf(!dbUrl).each(handOffs)(
  '$command.0 connect prints the page, waits for the person and reports what was saved',
  async ({ command, kind, name, page, person }) => {
    const server = fixture().origin;
    const url = `${server}${page}`;
    const argv: unknown = expect.arrayContaining([...command, '--wait']);
    const asked = await malm(...command).ended;
    expect(asked.exitCode).toBe(0);
    expect(asked.envelope).toMatchObject({
      ok: true,
      data: {
        status: 'pending',
        kind,
        name,
        server,
        url,
        next_action: { argv, url, actor: 'user' },
      },
    });

    const waiting = malm(...command, '--wait', '30');
    await vi.waitFor(
      () => {
        expect(waiting.printed()).toContain('"event":"progress"');
      },
      { timeout: 15_000 },
    );
    await person();
    const done = await waiting.ended;
    expect(done.exitCode).toBe(0);
    expect(done.lines[0]).toMatchObject({ event: 'progress', url });
    expect(done.envelope).toMatchObject({
      ok: true,
      data: { status: 'connected', kind, name, server },
    });
    // Asked again once it exists, there is nothing left for the person to do.
    expect((await malm(...command).ended).envelope).toMatchObject({
      data: { status: 'connected' },
    });
  },
  30_000,
);

test.skipIf(!dbUrl)(
  'a wait that runs out fails with the page and the command to rerun',
  async () => {
    const url = `${fixture().origin}/settings/ai-providers?connect=deepseek`;
    const argv: unknown = expect.arrayContaining(['connect', 'deepseek', '--wait']);
    const { exitCode, envelope } = await malm('ai-providers', 'connect', 'deepseek', '--wait', '1')
      .ended;
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      error: {
        code: 'CONNECT_WAIT_TIMED_OUT',
        retryable: true,
        details: { next_action: { argv, url, actor: 'user' } },
      },
    });
  },
);

test.skipIf(!dbUrl)('a name no page can take is refused before anything is printed', async () => {
  for (const command of [
    ['ai-providers', 'connect', 'nope'],
    ['sandboxes', 'connect', 'docker'],
    ['secrets', 'connect', 'Not A Name'],
    ['secrets', 'connect', 'x', '--wait', '0'],
  ]) {
    const { exitCode, envelope } = await malm(...command).ended;
    expect(exitCode).not.toBe(0);
    expect(envelope).toMatchObject({ ok: false });
  }
});

test.skipIf(!dbUrl)(
  'a plan login that needs a new sign-in is not connected until it works again',
  async () => {
    const { db } = fixture();
    await savePlanLogin(db, orgA, 'chatgpt-plan');
    await db.execute(
      sql`UPDATE malm.secrets SET sign_in_required_at=now() WHERE org_id=${orgA}::uuid AND name='chatgpt-plan'`,
    );

    const asked = await malm('ai-providers', 'connect', 'openai').ended;
    expect(asked.envelope).toMatchObject({ data: { status: 'pending' } });

    const waiting = malm('ai-providers', 'connect', 'openai', '--wait', '30');
    await vi.waitFor(
      () => {
        expect(waiting.printed()).toContain('"event":"progress"');
      },
      { timeout: 15_000 },
    );
    // What a finished sign-in does to the row.
    await db.execute(
      sql`UPDATE malm.secrets SET sign_in_required_at=NULL WHERE org_id=${orgA}::uuid AND name='chatgpt-plan'`,
    );
    expect((await waiting.ended).envelope).toMatchObject({ data: { status: 'connected' } });
  },
  30_000,
);

test.skipIf(!dbUrl)('a disabled chosen key leaves the other one to choose', async () => {
  // A named variable marks a secret as this provider's, chosen or not.
  const stored = '{"SI_API_KEY":"si_synthetic.value"}';
  await personSaves('si-old', 'sandbox', stored);
  await personSaves('si-new', 'sandbox', stored);
  await personChoosesSandbox('slashinfra', 'si-old');
  await fixture().db.execute(
    sql`UPDATE malm.secrets SET status='disabled' WHERE org_id=${orgA}::uuid AND name='si-old'`,
  );
  const argv: unknown = expect.arrayContaining(['si-new']);
  expect((await malm('sandboxes', 'connect', 'slashinfra').ended).envelope).toMatchObject({
    data: { status: 'saved', next_action: { argv } },
  });
});

const token = 'one-time-sign-in-token-sentinel';

/** A `malm server up` of this API, with a Docker and a browser opener that record their calls. */
const localServer = async (recorded: object = {}, { openerExit = 0 } = {}) => {
  const root = await mkdtemp(join(tmpdir(), 'malm-local-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const bin = join(root, 'bin');
  await mkdir(join(root, 'server'), { recursive: true });
  await mkdir(bin);
  const { origin } = fixture();
  await writeFile(
    join(root, 'server', 'state.json'),
    JSON.stringify({
      schema_version: 2,
      runtime: 'compose',
      status: 'ready',
      port: Number(new URL(origin).port),
      origin,
      profile: 'local',
      ...recorded,
    }),
  );
  const script = async (name: string, body: string) =>
    writeFile(join(bin, name), `#!${process.execPath}\nconst fs = require('node:fs');\n${body}`, {
      mode: 0o755,
    });
  const calls = join(root, 'calls');
  await script(
    'docker',
    `fs.appendFileSync(${JSON.stringify(calls)}, process.argv.slice(2).join(' ') + '\\n');
     console.log(JSON.stringify({ command: 'sign-in-token', token: ${JSON.stringify(token)} }));`,
  );
  const opened = join(root, 'opened');
  const open = `const file = process.argv[2];
    fs.writeFileSync(${JSON.stringify(opened)}, JSON.stringify({
      args: process.argv.slice(2), mode: fs.statSync(file).mode & 0o777, page: fs.readFileSync(file, 'utf8'),
    }));
    process.exit(${String(openerExit)});`;
  await script('open', open);
  await script('xdg-open', open);
  return { env: { home: root, path: `${bin}:${process.env['PATH'] ?? ''}` }, calls, opened };
};

test.skipIf(!dbUrl)(
  'on the local server --wait opens the browser signed in and prints the token nowhere',
  async () => {
    const { env, calls, opened } = await localServer();
    const waiting = run(env, ['secrets', 'connect', 'local-api', '--wait', '30']);
    await vi.waitFor(
      () => {
        expect(existsSync(opened)).toBe(true);
        expect(statSync(opened).size).toBeGreaterThan(0);
      },
      { timeout: 15_000 },
    );
    const page = openedSchema.parse(JSON.parse(readFileSync(opened, 'utf8')));
    const [file] = page.args;
    expect(page.mode).toBe(0o600);
    expect(page.args.join(' ')).not.toContain(token);
    const target = `${fixture().origin}/local-sign-in#token=${token}&to=${encodeURIComponent('/settings/secrets?add=local-api')}`;
    expect(page.page).toContain(JSON.stringify(target));
    await personSaves('local-api', 'trial');
    const done = await waiting.ended;
    expect(done.exitCode).toBe(0);
    expect(waiting.printed()).not.toContain(token);
    expect(waiting.errors()).not.toContain(token);
    expect(readFileSync(calls, 'utf8')).toContain('sign-in-token --org');
    expect(readFileSync(calls, 'utf8')).not.toContain(token);
    expect(existsSync(file)).toBe(false);
  },
  30_000,
);

test.skipIf(!dbUrl)('no browser is opened for a server others can reach', async () => {
  const { env, calls, opened } = await localServer({ public_origin: 'https://malm.example.com' });
  await run(env, ['secrets', 'connect', 'shared-api', '--wait', '1']).ended;
  expect(existsSync(opened)).toBe(false);
  expect(existsSync(calls)).toBe(false);
});

/** The file the browser opener was given, once the wait has started. */
const openedFile = async (opened: string, waiting: { printed: () => string }) => {
  await vi.waitFor(
    () => {
      expect(waiting.printed()).toContain('"event":"progress"');
    },
    { timeout: 15_000 },
  );
  return openedSchema.parse(JSON.parse(readFileSync(opened, 'utf8'))).args[0];
};

test.skipIf(!dbUrl)('closing the terminal removes the sign-in file', async () => {
  const { env, opened } = await localServer();
  const waiting = run(env, ['secrets', 'connect', 'hangup-api', '--wait', '30']);
  const file = await openedFile(opened, waiting);
  expect(existsSync(file)).toBe(true);
  waiting.kill('SIGHUP');
  await vi.waitFor(() => {
    expect(existsSync(file)).toBe(false);
  });
});

test.skipIf(!dbUrl)('it does not say a browser opened when the opener failed', async () => {
  const { env, opened } = await localServer({}, { openerExit: 3 });
  const waiting = run(env, ['secrets', 'connect', 'no-browser-api', '--wait', '1']);
  const file = await openedFile(opened, waiting);
  await waiting.ended.catch(() => null);
  expect(waiting.printed()).not.toContain('signed in');
  expect(existsSync(file)).toBe(false);
});

test.skipIf(!dbUrl)('a server record that cannot be read does not stop the wait', async () => {
  const { env } = await localServer();
  await writeFile(join(env.home, 'server', 'state.json'), 'not json');
  const waiting = run(env, ['secrets', 'connect', 'bad-record-api', '--wait', '1']);
  await waiting.ended.catch(() => null);
  expect(waiting.printed()).toContain('CONNECT_WAIT_TIMED_OUT');
});
