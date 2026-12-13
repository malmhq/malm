import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { Database } from '../../../../database/connection.ts';
import { secretCipher } from '../../../../secrets/encryption.ts';
import { executionControllerConfigSchema } from '../config.schema.ts';
import { production } from '../control.fixture.ts';
import {
  ensureProviderModelSecret,
  ensureProviderSecret,
  providerModelSecretName,
} from './model-secret.ts';
import type { ModelSecretStore } from './model-secret.ts';

const orgId = '40000000-0000-4000-8000-000000000001';
const record = { id: '70000000-0000-4000-8000-000000000001', revision: 2, value: 'sk-model' };
const stored = { malm_secret_id: record.id, malm_secret_revision: String(record.revision) };
const base = {
  provider: 'e2b',
  orgId,
  modelSecret: 'anthropic',
  record,
  providerKey: 'e2b-key',
};

const failing = () => {
  throw new Error('The provider was not expected to be called.');
};

describe('providerModelSecretName', () => {
  test('the controller database is the model secret store', () => {
    const store = (pool: Database): ModelSecretStore => pool;
    expect(store).toBeTypeOf('function');
  });

  test('is stable per organization, sandbox and model provider', () => {
    const name = providerModelSecretName(orgId, 'e2b', 'anthropic');
    expect(name).toBe(providerModelSecretName(orgId, 'e2b', 'anthropic'));
    expect(name).toMatch(/^malm-model-[a-f0-9]{64}$/u);
    expect(providerModelSecretName(orgId, 'e2b', 'openai')).not.toBe(name);
    expect(providerModelSecretName(orgId, 'other', 'anthropic')).not.toBe(name);
    expect(
      providerModelSecretName('40000000-0000-4000-8000-000000000002', 'e2b', 'anthropic'),
    ).not.toBe(name);
  });
});

describe('ensureProviderSecret', () => {
  test('pushes the key the first time and names it for the proxy rule', async () => {
    const requests: object[] = [];
    const name = await ensureProviderSecret({
      ...base,
      run: (request) => {
        requests.push(request);
        return Promise.resolve(
          requests.length === 1
            ? { action: 'get', found: false }
            : { action: 'write', secret_id: 'sec_1', version: 1 },
        );
      },
    });
    expect(name).toBe(providerModelSecretName(orgId, 'e2b', 'anthropic'));
    expect(requests).toStrictEqual([
      { action: 'get', name },
      { action: 'create', name, value: record.value, metadata: stored },
    ]);
  });

  test('reuses the stored key while the model secret revision is unchanged', async () => {
    let calls = 0;
    const name = await ensureProviderSecret({
      ...base,
      run: () => {
        calls++;
        return Promise.resolve({
          action: 'get',
          found: true,
          secret_id: 'sec_1',
          metadata: stored,
        });
      },
    });
    expect(name).toBe(providerModelSecretName(orgId, 'e2b', 'anthropic'));
    expect(calls).toBe(1);
  });

  test('replaces the stored key when the model secret is replaced', async () => {
    const requests: object[] = [];
    await ensureProviderSecret({
      ...base,
      record: { ...record, revision: 3, value: 'sk-replaced' },
      run: (request) => {
        requests.push(request);
        return Promise.resolve(
          requests.length === 1
            ? {
                action: 'get',
                found: true,
                secret_id: 'sec_1',
                metadata: { ...stored, malm_secret_revision: '2' },
              }
            : { action: 'write', secret_id: 'sec_1', version: 2 },
        );
      },
    });
    expect(requests[1]).toStrictEqual({
      action: 'update',
      name: providerModelSecretName(orgId, 'e2b', 'anthropic'),
      value: 'sk-replaced',
      metadata: { malm_secret_id: record.id, malm_secret_revision: '3' },
    });
  });

  test('refuses a provider run with no sandbox key before touching the provider', async () => {
    let called = false;
    await expect(
      ensureProviderSecret({
        ...base,
        providerKey: '',
        run: () => {
          called = true;
          return Promise.resolve({ action: 'get', found: false });
        },
      }),
    ).rejects.toMatchObject({ code: 'SANDBOX_PROVIDER_KEY_REJECTED' });
    expect(called).toBe(false);
  });

  test('refuses a provider with no secret store rather than pushing anywhere else', async () => {
    await expect(
      ensureProviderSecret({ ...base, provider: 'docker', run: failing }),
    ).rejects.toMatchObject({ code: 'SANDBOX_FEATURE_UNSUPPORTED' });
  });
});

describe('ensureProviderModelSecret', () => {
  const keyFile = async () => {
    const directory = await mkdtemp(join(tmpdir(), 'malm-model-secret-'));
    const path = join(directory, 'keys.json');
    await writeFile(path, JSON.stringify({ active: 'a', keys: { a: '11'.repeat(32) } }), {
      mode: 0o600,
    });
    return { path, directory };
  };

  const config = (path: string) =>
    executionControllerConfigSchema.parse({
      ...production,
      CONNECTION_KEYS_FILE: path,
    });

  const pool = (rows: object[]): ModelSecretStore => ({
    transaction: (work) => work({ execute: () => Promise.resolve({ rows }) }),
  });

  test('reads the stored model key and pushes it to the provider', async () => {
    const file = await keyFile();
    const cipher = secretCipher({ active: 'a', keys: { a: '11'.repeat(32) } });
    const row = {
      org_id: orgId,
      id: record.id,
      revision: record.revision,
      ...cipher.encrypt(JSON.stringify({ value: record.value, history: [] }), {
        org_id: orgId,
        id: record.id,
        revision: record.revision,
      }),
    };
    const requests: object[] = [];
    const name = await ensureProviderModelSecret({
      config: config(file.path),
      pool: pool([row]),
      orgId,
      provider: 'e2b',
      modelSecret: 'anthropic',
      providerKey: 'e2b-key',
      run: (request) => {
        requests.push(request);
        return Promise.resolve(
          requests.length === 1
            ? { action: 'get', found: false }
            : { action: 'write', secret_id: 'sec_1', version: 1 },
        );
      },
    });
    expect(name).toBe(providerModelSecretName(orgId, 'e2b', 'anthropic'));
    expect(requests[1]).toStrictEqual({
      action: 'create',
      name,
      value: record.value,
      metadata: stored,
    });
  });

  test('fails with the model secret code when the organization has none', async () => {
    const file = await keyFile();
    await expect(
      ensureProviderModelSecret({
        config: config(file.path),
        pool: pool([]),
        orgId,
        provider: 'e2b',
        modelSecret: 'anthropic',
        providerKey: 'e2b-key',
        run: failing,
      }),
    ).rejects.toMatchObject({ code: 'SANDBOX_MODEL_SECRET_MISSING' });
  });
});
