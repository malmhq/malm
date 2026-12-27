import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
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
const malm = (...argv: string[]) => {
  let printed = '';
  const child = spawn(process.execPath, [cli, '--json', ...argv], {
    env: {
      PATH: process.env['PATH'],
      HOME: home,
      MALM_HOME: home,
      MALM_API_ORIGIN: fixture().origin,
      MALM_API_KEY: headers.authorization.replace('Bearer ', ''),
    },
  });
  child.stdout.on('data', (chunk) => {
    printed += String(chunk);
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
  return { ended, printed: () => printed };
};

/** What the web dialogs do: the person's own save, never through the CLI. */
const personSaves = async (name: string, use: 'model' | 'sandbox' | 'trial') => {
  const response = await fixture().servers.publicApi.inject({
    method: 'POST',
    url: `/v1/orgs/${orgA}/secrets`,
    headers,
    payload: {
      name,
      use,
      auth: { type: 'static' },
      destinations: use === 'trial' ? ['https://api.example.com'] : [],
      value,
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
