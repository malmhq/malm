import { expect, test } from 'vitest';
import { mtestEvalConfigSchema } from '@malm/eval-contracts';
import { requireUnreservedEnvironment } from './provider-runtime.ts';

const config = mtestEvalConfigSchema.parse({
  name: 'Fixture evaluation',
  evaluation_id: 'fixture-evaluation',
  company: {
    id: 'malm',
    name: 'Malm',
    logo_url: 'https://example.invalid/logo.svg',
    product: { id: 'mtest', name: 'MTEST' },
  },
  source: { kind: 'npm', package: 'docs', version: '1.0.0' },
  interface: { kind: 'plugin', commands: ['example'] },
  env: {
    MODEL_KEY: { kind: 'env', from_env: 'MODEL_KEY' },
    VERCEL_TOKEN: { kind: 'env', from_env: 'VERCEL_TOKEN' },
  },
  agents: {
    trials: [{ kind: 'codex', model: 'gpt-5.5', auth: { kind: 'api-key', key_env: 'MODEL_KEY' } }],
  },
  settings: { repetitions: 1, concurrency: 1 },
  scenarios: [
    {
      id: 'one',
      prompt: 'Do the task.',
      requirements: [
        {
          id: 'help',
          kind: 'cli',
          match: { any_of: [{ prefix: ['example', '--help'] }] },
          expect: { exit_code: 0 },
        },
      ],
    },
  ],
});

test('a launch refuses an eval env named after the provider selected since admission', () => {
  expect(() => {
    requireUnreservedEnvironment('docker', config);
  }).not.toThrow();
  expect(() => {
    requireUnreservedEnvironment('vercel', config);
  }).toThrow(expect.objectContaining({ code: 'SANDBOX_ENV_RESERVED' }));
});
