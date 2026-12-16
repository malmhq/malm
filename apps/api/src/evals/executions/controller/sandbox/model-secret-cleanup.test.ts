import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { parseJson } from '@malm/contracts';
import { providerControllerConfig } from '../config.fixture.ts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { ControllerOperationError } from '../diagnostics.ts';
import {
  deleteHeldProviderSecrets,
  ensureProviderModelSecret,
  loadHeldProviderSecrets,
} from './model-secret.ts';

const orgId = '00000000-0000-4000-8000-000000000002';
let root: string;
let config: ExecutionControllerConfig;

/** Stands in for the sealed helper: logs each call and accepts only the provider's own key. */
const helper = (log: string) => `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs');
const { provider, action } = JSON.parse(readFileSync(0, 'utf8'));
const key = process.env.E2B_API_KEY ?? process.env.SI_API_KEY;
appendFileSync(${JSON.stringify(log)}, provider + ' ' + action + ' ' + key + '\\n');
if (key !== provider + '-key') {
  console.error('SANDBOX_PROVIDER_KEY_REJECTED');
  process.exit(3);
}
console.log(JSON.stringify({ action: 'delete' }));
`;

const calls = async () =>
  (await readFile(join(root, 'calls'), 'utf8').catch(() => '')).split('\n').filter(Boolean);
const heldOnDisk = async () =>
  parseJson(await readFile(join(root, 'provider-secrets.json'), 'utf8'));

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'malm-model-secret-'));
  const python = join(root, 'python');
  await writeFile(python, helper(join(root, 'calls')), { mode: 0o755 });
  config = {
    ...providerControllerConfig(),
    CONTROLLER_STATE_DIRECTORY: root,
    CONTROLLER_RUNTIME_DIRECTORY: root,
    CONTROLLER_PYTHON: python,
  };
});
afterEach(() => rm(root, { recursive: true }));

const push = (provider: 'e2b' | 'slashinfra') =>
  ensureProviderModelSecret({
    config,
    orgId,
    sandbox: { provider, secret: provider },
    secret: { provider: 'anthropic', id: 'model-1', name: 'anthropic', revision: 1, value: 'v' },
    providerKey: provider + '-key',
    run: (request) =>
      Promise.resolve(
        'value' in request
          ? { action: 'write', secret_id: 'stored', version: 1 }
          : { action: 'get', found: false },
      ),
  });

const keys: Record<string, string> = { e2b: 'e2b-key', slashinfra: 'slashinfra-key' };
const sweep = async (stored: Record<string, string>, onStart = false) => {
  const codes: unknown[] = [];
  await deleteHeldProviderSecrets({
    config,
    providerKeyOf: ({ sandbox }) => Promise.resolve(stored[sandbox.secret ?? ''] ?? ''),
    report: (error) => {
      codes.push(error instanceof ControllerOperationError ? error.code : error);
      return Promise.resolve();
    },
    ...(onStart
      ? { orgModelSecretNames: () => Promise.resolve(['anthropic', 'openai']) }
      : { stillActive: () => Promise.resolve(false) }),
  });
  return codes;
};

test('each copy is deleted with its own provider key after the organization switches', async () => {
  await push('e2b');
  await push('slashinfra');
  expect(await sweep(keys)).toStrictEqual([]);
  expect(await calls()).toStrictEqual(['e2b delete e2b-key', 'slashinfra delete slashinfra-key']);
  expect(await heldOnDisk()).toStrictEqual([]);
});

test('a failed delete is reported, stays held and does not stop the others', async () => {
  await push('e2b');
  await push('slashinfra');
  expect(await sweep({ ...keys, e2b: 'revoked' })).toStrictEqual(['SANDBOX_PROVIDER_KEY_REJECTED']);
  expect(await heldOnDisk()).toMatchObject([{ sandbox: { provider: 'e2b', secret: 'e2b' } }]);
  expect(await sweep(keys)).toStrictEqual([]);
  expect(await heldOnDisk()).toStrictEqual([]);
});

test('a start cleans every model secret name, only at the provider that received a copy', async () => {
  await push('e2b');
  expect(await sweep(keys, true)).toStrictEqual([]);
  expect(await calls()).toStrictEqual(['e2b delete e2b-key', 'e2b delete e2b-key']);
  expect(await heldOnDisk()).toStrictEqual([]);
});

test('a restart reads back what it wrote', async () => {
  await push('e2b');
  const written = await readFile(join(root, 'provider-secrets.json'), 'utf8');
  await sweep(keys);
  await writeFile(join(root, 'provider-secrets.json'), written);
  await loadHeldProviderSecrets(config);
  expect(await sweep(keys)).toStrictEqual([]);
  expect(await calls()).toHaveLength(2);
});
