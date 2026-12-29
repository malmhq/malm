/**
 * #594, through the built CLI: no terminal, no OpenCode and no Codex, signed in with an API
 * key. The providers are fakes; the older servers are stand-ins.
 */
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { jsonObjectSchema, parseJson } from '@malm/contracts';
import { planDisplayName } from '@malm/eval-contracts';
import { buildCliArtifact } from '../../apps/cli/build.ts';
import { childOutputSchema } from '../cli/named-server.schema.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import { openai, openaiAnswers } from '../web/openai-fake.fixture.ts';
import { fixture, orgA, useSecretSuite } from './secret-suite.fixture.ts';

useSecretSuite({
  claudeClient: {
    clientId: 'fake-client',
    scope: 'fake-scope',
    deviceAuthorizationUrl: 'https://claude.test/device/code',
    tokenUrl: 'https://claude.test/token',
    verificationOrigin: 'https://claude.test',
  },
});

const opencode = { approved: false };
const answers: Record<string, () => Response> = {
  ...openaiAnswers,
  '/console/auth/device/code': () =>
    Response.json({
      device_code: 'device-code-sentinel',
      user_code: 'WDJB-MJHT',
      verification_uri_complete: '/console/device?user_code=WDJB-MJHT',
      expires_in: 600,
      interval: 1,
    }),
  '/console/auth/device/token': () =>
    opencode.approved
      ? Response.json({
          access_token: 'access-token-sentinel',
          refresh_token: 'refresh-token-sentinel',
          token_type: 'Bearer',
          expires_in: 2_592_000,
          org_id: null,
        })
      : Response.json({ error: 'authorization_pending' }, { status: 400 }),
  '/console/api/orgs': () => Response.json([{ id: 'wrk_a', name: 'Alpha' }]),
  '/device/code': () =>
    Response.json({
      device_code: 'device-code-sentinel',
      user_code: 'CLDE-CODE',
      verification_uri: 'https://claude.test/device',
      expires_in: 600,
      interval: 1,
    }),
  '/token': () =>
    opencode.approved
      ? Response.json({ access_token: `sk-ant-oat01-${'x'.repeat(90)}`, expires_in: 2_592_000 })
      : Response.json({ error: 'authorization_pending' }, { status: 400 }),
};

const realFetch = globalThis.fetch;
let scratch: string;

beforeAll(async () => {
  vi.stubGlobal('fetch', ((input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    return ['opencode.ai', 'auth.openai.com', 'claude.test'].includes(url.hostname)
      ? Promise.resolve(answers[url.pathname]?.() ?? new Response('', { status: 404 }))
      : realFetch(input, init);
  }) satisfies typeof fetch);
  scratch = await mkdtemp(join(tmpdir(), 'malm-plan-sign-in-'));
  await mkdir(join(scratch, 'project'));
  await buildCliArtifact(join(scratch, 'cli'));
}, 120_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await rm(scratch, { recursive: true, force: true });
});

/** The built CLI with `--json`, an empty PATH and no terminal. */
const malm = async (origin: string, args: string[]) => {
  const preload = new URL('../cli/fake-machine.preload.ts', import.meta.url).href;
  const done = await promisify(execFile)(
    process.execPath,
    [
      '--import',
      preload,
      join(scratch, 'cli/dist/index.js'),
      '--json',
      '--allow-loopback-http',
    ].concat(args),
    {
      cwd: join(scratch, 'project'),
      env: {
        PATH: '',
        HOME: scratch,
        MALM_HOME: join(scratch, 'home'),
        MALM_API_ORIGIN: origin,
        MALM_API_KEY: 'malm_synthetic-a',
      },
    },
  ).catch((error: unknown) => error);
  const { stdout } = childOutputSchema.parse(done);
  return jsonObjectSchema.parse(parseJson(stdout.trim().split('\n').at(-1) ?? ''));
};

/** The argv the CLI says to run next, without its leading `malm`. */
const nextArgv = (result: Record<string, unknown>) => {
  const data = jsonObjectSchema.parse(result['data']);
  const action = jsonObjectSchema.parse(data['next_action']);
  expect.assert(Array.isArray(action['argv']));
  return action['argv'].slice(1).map(String);
};

const nextPoll = () => new Promise((done) => setTimeout(done, 1100));

test.skipIf(!dbUrl).each([
  ['chatgpt-plan', 'https://auth.openai.com/codex/device', 'GPT4-CODE'],
  ['opencode-go-plan', 'https://opencode.ai/console/device?user_code=WDJB-MJHT', 'WDJB-MJHT'],
  ['claude-plan', 'https://claude.test/device', 'CLDE-CODE'],
])(
  'an API key signs in to %s with no terminal and no local agent',
  async (plan, url, code) => {
    Object.assign(openai, { status: 403 });
    opencode.approved = false;
    const { origin } = fixture();
    const started = await malm(origin, ['ai-providers', 'add', plan]);
    expect(started).toMatchObject({
      ok: true,
      data: { status: 'pending', plan, server: origin, verification_uri: url, user_code: code },
    });
    const poll = nextArgv(started);
    expect(poll).toContain('--poll');
    expect(started['next']).toMatch(new RegExp(`run:\nmalm ${poll.join(' ')}$`));
    const again: unknown = expect.stringMatching(
      new RegExp(`\\nmalm .* ai-providers add ${plan}$`),
    );
    expect(await malm(origin, ['ai-providers', 'add', plan, '--poll', 'nope'])).toMatchObject({
      ok: false,
      error: {
        code: 'INVALID_ARGUMENTS',
        message: 'The sign-in id after --poll is not valid.',
        hint: again,
      },
    });
    expect(
      await malm(origin, ['ai-providers', 'add', plan, '--poll', crypto.randomUUID()]),
    ).toMatchObject({ ok: false, error: { code: 'PLAN_SIGN_IN_ENDED' } });

    await nextPoll();
    const waiting = await malm(origin, poll);
    expect(waiting).toMatchObject({ ok: true, data: { status: 'pending', interval_seconds: 1 } });
    expect(nextArgv(waiting)).toStrictEqual(poll);

    Object.assign(openai, { status: 200 });
    opencode.approved = true;
    await nextPoll();
    expect(await malm(origin, poll)).toMatchObject({
      ok: true,
      data: { name: plan, use: 'plan', status: 'active' },
    });
    const listed = await fixture().servers.publicApi.inject({
      url: `/v1/orgs/${orgA}/secrets`,
      headers: { authorization: 'Bearer malm_synthetic-a' },
    });
    expect(listed.body).toContain(plan);
    expect(await malm(origin, poll)).toMatchObject({
      ok: false,
      error: { code: 'PLAN_SIGN_IN_ENDED' },
    });
  },
  60_000,
);

const plans = ['claude-plan', 'chatgpt-plan', 'opencode-go-plan'] as const;

test
  .skipIf(!dbUrl)
  .each(
    plans.flatMap((plan) => plans.filter((other) => other !== plan).map((other) => [plan, other])),
  )(
  'a %s sign-in polled as %s reports the plan the server saved',
  async (plan, other) => {
    Object.assign(openai, { status: 200 });
    opencode.approved = true;
    const { origin } = fixture();
    const poll = nextArgv(await malm(origin, ['ai-providers', 'add', plan]));
    await nextPoll();
    const done = await malm(
      origin,
      poll.map((word) => (word === plan ? other : word)),
    );
    expect(done).toMatchObject({ ok: true, data: { name: plan, status: 'active' } });
    const said: unknown = expect.stringContaining(
      `This sign-in is for the ${planDisplayName(plan)}`,
    );
    expect(done['next']).toStrictEqual(said);
  },
  60_000,
);

/** A server that cannot start the sign-in: it knows the account, and answers a start with `status`. */
const refusingServer = async (status: 403 | 404 | 501) => {
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/v1/me') {
      response.end(
        JSON.stringify({
          actor: { kind: 'api-key', id: 'fixture' },
          organization: { id: orgA, name: 'Fixture', status: 'active' },
        }),
      );
      return;
    }
    if (request.url?.endsWith('/secrets')) {
      response.end(JSON.stringify({ items: [], next_cursor: null }));
      return;
    }
    const code = status === 403 ? 'ORG_ADMIN_REQUIRED' : 'NOT_FOUND';
    response
      .writeHead(status)
      .end(JSON.stringify({ error: { code, message: 'No.', retryable: false, request_id: 'r' } }));
  });
  await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening));
  const address = server.address();
  expect.assert(address && typeof address !== 'string');
  return { server, origin: `http://127.0.0.1:${String(address.port)}` };
};

test.each([
  [404, '0.5.4'],
  [403, '0.7.0'],
] as const)(
  'a server that answers %s is named as too old',
  async (status, version) => {
    const { server, origin } = await refusingServer(status);
    expect(await malm(origin, ['ai-providers', 'add', 'chatgpt-plan'])).toMatchObject({
      ok: false,
      error: {
        code: 'PLAN_SIGN_IN_SERVER_TOO_OLD',
        message: `This server is too old for this sign-in: it needs Malm server ${version} or newer.`,
      },
    });
    server.close();
  },
  60_000,
);

const connectHint: unknown = expect.stringMatching(
  /ai-providers connect anthropic.*address it prints.*--wait.*already saved.*add claude-plan in their own terminal/u,
);

test.each([501, 404, 403] as const)(
  'Claude falls back to a pasted token, and says why, when a start answers %s',
  async (status) => {
    const { server, origin } = await refusingServer(status);
    // With no terminal there is nothing to paste into: the reason and the way are named.
    expect(await malm(origin, ['ai-providers', 'add', 'claude-plan'])).toMatchObject({
      ok: false,
      error: {
        code: 'INVALID_ARGUMENTS',
        message:
          'This server has no Claude browser sign-in, so a setup token is used instead. No token was given, and this is not an interactive terminal.',
        hint: connectHint,
      },
    });
    server.close();
  },
  60_000,
);
