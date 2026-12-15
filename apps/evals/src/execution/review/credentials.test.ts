import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import type { EvalAgent } from '@malm/eval-contracts';
import { acquireReviewCredentials, readPlanLoginSecrets } from './credentials.ts';

const nonce = 'n'.repeat(43);
const claude: EvalAgent = {
  kind: 'claude',
  model: 'claude-sonnet-5-5',
  auth: { kind: 'api-key', key_env: 'ANTHROPIC_API_KEY' },
};

test('a key reviewer sends its nonce as the provider key, as before', () => {
  expect(acquireReviewCredentials(claude, nonce, false)).toStrictEqual({
    environment: { ANTHROPIC_API_KEY: nonce },
    secrets: [nonce],
  });
});

test('a plan reviewer sends no provider key and still redacts its nonce', () => {
  expect(acquireReviewCredentials(claude, nonce, true)).toStrictEqual({
    environment: {},
    secrets: [nonce],
  });
});

test('a plan login is redacted as a whole and as each token inside it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-review-login-'));
  const file = join(directory, 'auth.json');
  const whole = JSON.stringify({ tokens: { access_token: 'access-sentinel' } });
  await writeFile(file, whole + '\n');
  try {
    expect((await readPlanLoginSecrets(file)).sort()).toStrictEqual(
      [whole, 'access-sentinel'].sort(),
    );
    expect(await readPlanLoginSecrets(undefined)).toStrictEqual([]);
  } finally {
    await rm(directory, { recursive: true });
  }
});
