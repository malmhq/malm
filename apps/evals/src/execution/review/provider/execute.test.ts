import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { isJsonObject, parseJson } from '@malm/contracts';
import type { EvalAgent } from '@malm/eval-contracts';

const sent = vi.hoisted(() => ({ request: '', failure: '' }));

vi.mock('node:child_process', () => {
  const execFile = () => undefined;
  // The helper is not run: its request is captured and its transport fails with the login in the message.
  Object.defineProperty(execFile, promisify.custom, {
    value: () =>
      Object.assign(Promise.reject(new Error(sent.failure)), {
        child: {
          stdin: {
            on: () => undefined,
            end: (request: string) => {
              sent.request = request;
            },
          },
          kill: () => undefined,
        },
      }),
  });
  return { execFile };
});

const { executeProviderReview } = await import('./execute.ts');

const nonce = 'n'.repeat(43);
const accessToken = 'access-token-sentinel-' + 'a'.repeat(40);
const authJson = JSON.stringify({ tokens: { access_token: accessToken } });
const reviewer: EvalAgent = {
  harness: 'codex',
  model: 'openai/gpt-5.5',
  host: 'openai' as const,
  auth: { kind: 'chatgpt-plan' },
};

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'malm-provider-review-'));
  sent.request = '';
  sent.failure = `transport failed with ${accessToken}`;
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

const run = async (
  planLogin: string | undefined,
  modelSecret = false,
  agent: EvalAgent = reviewer,
) => {
  const snapshot = join(directory, 'snapshot');
  await mkdir(snapshot);
  await writeFile(join(snapshot, 'manifest.json'), '{}');
  await executeProviderReview(
    {
      runtime: { image_id: 'image', client_version: '1.0.0', rewardkit_version: '0.2.3' },
      reviewer: agent,
      snapshot,
      prompt: 'review',
      schema: {},
      credential: nonce,
      ...(planLogin ? { planLogin } : {}),
    },
    {
      directory,
      python: 'python3',
      provider: {
        protocol: 'controller_provider_review_v1',
        provider: 'e2b',
        sandbox_timeout_sec: 60,
        labels: {},
        ...(modelSecret
          ? {
              model_secret: {
                name: 'malm-model-test',
                host: 'api.openai.com',
                header: 'authorization',
                prefix: 'Bearer ',
              },
            }
          : {}),
        key_file: join(directory, 'key'),
        session_id: '00000000-0000-4000-8000-000000000001',
      },
    },
  );
};

const sentRequest = () => {
  const request = parseJson(sent.request);
  if (!isJsonObject(request)) {
    throw new Error('The helper request is not an object.');
  }
  return request;
};

test('a plan reviewer sends the adapter no model environment, so no placeholder key hides its login', async () => {
  const login = join(directory, 'auth.json');
  await writeFile(login, authJson);
  await run(login);
  expect(sentRequest()['model_environment']).toStrictEqual({});
  expect(sentRequest()['plan_login_file']).toStrictEqual(login);
});

test('a proxied key reviewer sends the placeholder in its credential variable', async () => {
  await run(undefined, true);
  expect(sentRequest()['model_environment']).toStrictEqual({
    OPENAI_API_KEY: 'malm-sandbox-proxy-placeholder',
  });
});

test('an OpenCode Go reviewer is asked for the opencode-go model with its key', async () => {
  await run(undefined, false, {
    harness: 'opencode',
    model: 'zai/glm-5',
    host: 'opencode-go',
    auth: { kind: 'api-key', key_env: 'OPENCODE_API_KEY' },
  });
  expect(sentRequest()['request']).toMatchObject({ model: 'opencode-go/glm-5' });
  expect(sentRequest()['model_environment']).toStrictEqual({ OPENCODE_API_KEY: nonce });
});

test('a sandbox with no header proxy carries the delivered key', async () => {
  await run(undefined);
  expect(sentRequest()['model_environment']).toStrictEqual({ OPENAI_API_KEY: nonce });
});

test('a token inside the plan login is redacted from the provider review failure', async () => {
  const login = join(directory, 'auth.json');
  await writeFile(login, authJson);
  await run(login);
  const scratch = (await readdir(directory)).find((name) => name.startsWith('.provider-reviewer-'));
  const detail = await readFile(
    join(directory, scratch ?? '', 'provider-review-error.txt'),
    'utf8',
  );
  expect(detail).not.toContain(accessToken);
  expect(detail).toContain('transport failed with');
});
