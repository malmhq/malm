import { expect, test } from 'vitest';
import { ControllerOperationError } from '../executions/controller/diagnostics.ts';
import { analysisPreparationMessage } from './selection.ts';

// The real path needs Postgres, object storage and a provider that refuses the model key.
test('a sandbox provider refusal before the analyst starts says what to do', () => {
  expect(
    analysisPreparationMessage(
      new ControllerOperationError('SANDBOX_PROVIDER_SECRET_LIMIT', 'No room for the key.', {
        hint: 'Delete unused secrets.',
      }),
    ),
  ).toStrictEqual('SANDBOX_PROVIDER_SECRET_LIMIT: No room for the key. Delete unused secrets.');
});
