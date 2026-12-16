import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { openDatabase } from '../../../database/connection.ts';
import { secretCipher } from '../../../secrets/encryption.ts';
import { providerControllerConfig } from './config.fixture.ts';
import type { ExecutionControllerConfig } from './config.schema.ts';
import { providerKeyReader } from './loop.ts';

const host = vi.hoisted(() => ({
  query: vi.fn<(query: string | { text: string }, params?: unknown[]) => Promise<unknown>>(),
}));
vi.mock('pg', async (importOriginal) => {
  const { EventEmitter } = await import('node:events');
  class Pool extends EventEmitter {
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
