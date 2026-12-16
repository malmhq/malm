import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { evaluationRuntimeNode } from '@malm/eval-contracts';
import { createObjectStore } from '@malm/object-storage';
import { openDatabase } from '../../../database/connection.ts';
import { secretCipher } from '../../../secrets/encryption.ts';
import { providerControllerConfig } from './config.fixture.ts';
import type { ExecutionControllerConfig } from './config.schema.ts';
import type { ControllerLoop } from './loop-state.ts';
import { controllerAttemptsDirectory } from './runtime.ts';
import { coordinateController, providerKeyReader } from './loop.ts';

const host = vi.hoisted(() => ({
  query: vi.fn<(query: string | { text: string }, params?: unknown[]) => Promise<unknown>>(),
}));
vi.mock('pg', async (importOriginal) => {
  const { EventEmitter } = await import('node:events');
  class Pool extends EventEmitter {
    query = host.query;
    connect() {
      return Promise.resolve(
        Object.assign(new EventEmitter(), { query: host.query, release: () => {} }),
      );
    }
  }
  return { ...(await importOriginal<object>()), Pool };
});

const orgId = '00000000-0000-4000-8000-000000000002';
const id = '00000000-0000-4000-8000-000000000003';
const keyFile = { active: 'k', keys: { k: 'a'.repeat(64) } };
const e2bKey = 'e2b_e2b.e2b';
const slashinfraKey = 'si_key_id.id';
let root: string;
let config: ExecutionControllerConfig;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'malm-loop-'));
  const path = join(root, 'keys.json');
  await writeFile(path, JSON.stringify(keyFile), { mode: 0o600 });
  config = { ...providerControllerConfig(), SECRET_KEYS_FILE: path };
});
afterEach(() => rm(root, { recursive: true }));

/** The organization's stored sandbox secrets and its current choice. */
const stored = (secrets: Record<string, string>, selection: [string, string | null]) =>
  host.query.mockImplementation((query, params = []) => {
    const text = typeof query === 'string' ? query : query.text;
    if (text.includes('sandbox_selections')) {
      return Promise.resolve({ rows: [selection] });
    }
    const name = Object.keys(secrets).find((key) => params.includes(key));
    if (!text.includes('FROM malm.secrets') || name === undefined) {
      return Promise.resolve({ rows: [] });
    }
    const scope = { org_id: orgId, id, revision: 1 };
    const payload = JSON.stringify({ value: secrets[name], history: [] });
    return Promise.resolve({
      rows: [{ ...scope, ...secretCipher(keyFile).encrypt(payload, scope) }],
    });
  });

const keyFor = (provider: 'e2b' | 'slashinfra', secret: string) =>
  providerKeyReader(
    config,
    openDatabase('postgresql://fixture@127.0.0.1:1/malm'),
  )({ name: 'malm-model-1', sandbox: { provider, secret }, orgId, secretId: id });

test('cleanup after a switch reads the key of the sandbox the copy was pushed to', async () => {
  stored({ old: e2bKey, new: slashinfraKey }, ['slashinfra', 'new']);
  await expect(keyFor('e2b', 'old')).resolves.toBe(e2bKey);
  stored({ old: slashinfraKey, new: e2bKey }, ['e2b', 'new']);
  await expect(keyFor('slashinfra', 'old')).resolves.toBe(slashinfraKey);
});

test.each<[string, string | null]>([
  ['e2b', 'shared'],
  ['slashinfra', 'shared'],
  ['slashinfra', 'other'],
  ['docker', null],
])('a reused secret name never yields another provider’s key (now %s, %s)', async (...now) => {
  const refused = { code: 'SANDBOX_PROVIDER_KEY_REJECTED' };
  stored({ shared: slashinfraKey, other: slashinfraKey }, now);
  await expect(keyFor('e2b', 'shared')).rejects.toMatchObject(refused);
  stored({ shared: e2bKey, other: slashinfraKey }, now);
  await expect(keyFor('slashinfra', 'shared')).rejects.toMatchObject(refused);
});

test.each([' ', '\n'])('a key stored after %j is checked and sent on without it', async (space) => {
  stored({ shared: space + slashinfraKey }, ['e2b', 'shared']);
  await expect(keyFor('e2b', 'shared')).rejects.toMatchObject({
    code: 'SANDBOX_PROVIDER_KEY_REJECTED',
  });
  await expect(keyFor('slashinfra', 'shared')).resolves.toBe(slashinfraKey);
});

/** A controller told to stop before its first pass: it starts, then ends. */
const stoppedLoop = (
  controller: ExecutionControllerConfig,
  pool: ControllerLoop['pool'],
): ControllerLoop => {
  const shutdown = new AbortController();
  shutdown.abort();
  return {
    config: controller,
    pool,
    store: createObjectStore({
      endpoint: controller.S3_ENDPOINT,
      region: controller.S3_REGION,
      accessKeyId: controller.S3_ACCESS_KEY_ID,
      secretAccessKey: controller.S3_SECRET_ACCESS_KEY,
    }),
    shutdown,
    runtimeManifest: { node: evaluationRuntimeNode, files: {} },
    retryAfter: new Map(),
    captureFailures: new Map(),
    automaticReviewFailures: new Map(),
    active: new Map(),
    control: new Map(),
    scopes: new Map(),
    activeTrials: 0,
    parentActions: new Set(),
    parentJobs: new Map(),
    startFailures: new Map(),
    ownAttemptsRequeued: false,
    recoveryAfter: undefined,
    replacedReleasesSettled: false,
    capacityWaitOn: undefined,
    counts: [],
    analysisOldestWaitingSeconds: 0,
    observedAt: 0,
    countRetryAt: 0,
    countsHealthy: false,
    countJob: undefined,
    running: () => false,
    report: (error) => expect.unreachable(String(error)),
  };
};

/** Start a controller over work directories a crash left, and list what each still holds. */
const startOver = async (work: Record<string, string[]>) => {
  for (const [path, facts] of Object.entries(work)) {
    const directory = join(root, path);
    await mkdir(join(directory, 'plan-login'), { recursive: true });
    await writeFile(join(directory, 'plan-login', 'claude-token'), 'login');
    for (const fact of facts) {
      await writeFile(join(directory, fact), '{}');
    }
  }
  host.query.mockResolvedValue({ rows: [{ live: true, safe: true }] });
  const pool = openDatabase('postgresql://fixture@127.0.0.1:1/malm');
  const loop = stoppedLoop({ ...config, CONTROLLER_STATE_DIRECTORY: root }, pool);
  await coordinateController(loop, pool);
  return Promise.all(
    Object.keys(work).map(async (path) => (await readdir(join(root, path))).toSorted()),
  );
};
const attempt = (trial: string) => join(controllerAttemptsDirectory, 'execution', trial, '1');
const deliveredKey = `delivered-model-key-${'a'.repeat(64)}.json`;

test('a controller start deletes the plan logins and delivered keys a crash left', async () => {
  const left = await startOver({
    [attempt('interrupted')]: [deliveredKey, deliveredKey + '.b.pending'],
    [attempt('released')]: [deliveredKey, 'outcome.json', 'capture-released.json'],
    [join('saved', 'action', 'trial')]: [],
    [join('analyses', 'analysis')]: [],
  });
  expect(left).toStrictEqual([[], ['capture-released.json', 'outcome.json'], [], []]);
});

test('a controller start keeps the redaction keys of an attempt whose capture is pending', async () => {
  const left = await startOver({ [attempt('uncaptured')]: [deliveredKey, 'outcome.json'] });
  expect(left).toStrictEqual([[deliveredKey, 'outcome.json']]);
});
