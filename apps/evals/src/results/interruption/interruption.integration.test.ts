import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { evaluationResultsArtifactSchema } from '@malm/eval-contracts';

const fixtures = join(import.meta.dirname, '../../../../../fixtures/results-interruptions');
const retainedArtifact = join(fixtures, 'retained-api-key-results.json');

test('a retained 0.4.0 api-key result artifact still parses', async () => {
  const artifact = evaluationResultsArtifactSchema.parse(
    JSON.parse(await readFile(retainedArtifact, 'utf8')),
  );
  expect({
    schema_version: artifact.schema_version,
    auth_method: artifact.execution.coding_agents[0]?.auth_method,
    trial_auth_method: artifact.execution.trials[0]?.auth_method,
    result: artifact.execution.trials[0]?.result,
    interruption: artifact.execution.trials[0]?.interruption,
  }).toStrictEqual({
    schema_version: '0.4.0',
    auth_method: 'api-key',
    trial_auth_method: 'api-key',
    result: 'passed',
    interruption: undefined,
  });
});
