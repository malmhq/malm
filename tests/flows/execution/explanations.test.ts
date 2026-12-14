import { expect, test } from 'vitest';
import { apiOrigin } from '../../../apps/cli/src/api-client/client.ts';
import { captureWaitExplanation } from '../../../apps/api/src/evals/executions/history/trials.ts';
import {
  hostedEvalConfigSchema,
  evaluationSetupConfigSchema,
  evaluationWriteSchema,
} from '@malm/eval-contracts';
import { readFile } from 'node:fs/promises';

test('post-trial waits distinguish pending capture and pending release', () => {
  expect([
    captureWaitExplanation({ capture: 2, release: 3 }),
    captureWaitExplanation({ capture: 0, release: 3 }),
    captureWaitExplanation({ capture: 0, release: 0 }),
  ]).toStrictEqual([
    {
      code: 'awaiting_capture',
      message: 'The trial has ended. Evidence capture is still pending.',
      trials: 2,
    },
    {
      code: 'awaiting_release',
      message: 'Evidence capture is complete; workspace release is not yet committed.',
      trials: 3,
    },
    undefined,
  ]);
});

test('new evaluations derive the name from configuration and name is required in stored configurations', async () => {
  const config = evaluationSetupConfigSchema.parse(
    JSON.parse(await readFile('tests/support/context7-smoke.json', 'utf8')),
  );
  const { name: configName, ...withoutName } = config;
  expect({
    evaluation: evaluationWriteSchema.parse({ config }),
    mismatched: evaluationWriteSchema.safeParse({ name: 'Another name', config }).success,
    missing: evaluationSetupConfigSchema.safeParse(withoutName).success,
    retained: hostedEvalConfigSchema.safeParse(withoutName).success,
  }).toStrictEqual({
    evaluation: { name: configName, config },
    mismatched: false,
    missing: false,
    retained: false,
  });
});

test('explicit invalid origins never fall back and loopback HTTP requires its explicit allowance', () => {
  expect([
    apiOrigin('https://api.malmhq.com', false),
    apiOrigin('http://127.0.0.1:3000', true),
  ]).toStrictEqual(['https://api.malmhq.com', 'http://127.0.0.1:3000']);
  for (const value of ['', 'https://api.malmhq.com/path', 'http://127.0.0.1:3000']) {
    expect(() => apiOrigin(value, false)).toThrow();
  }
});

test('new setup does not require a server UUID while runtime snapshots still do', async () => {
  const authored: unknown = JSON.parse(await readFile('tests/support/context7-smoke.json', 'utf8'));
  expect({
    setup: evaluationSetupConfigSchema.safeParse(authored).success,
    runtime: hostedEvalConfigSchema.safeParse(authored).success,
  }).toStrictEqual({ setup: true, runtime: false });
});
