import { expect, test } from 'vitest';
import { trialCheckpointIncomplete, trialCheckpointScopeInvalid } from './capture.schema.ts';

test('capture errors name their code and the evidence to preserve', () => {
  const incomplete = trialCheckpointIncomplete();
  expect(incomplete.code).toBe('TRIAL_CHECKPOINT_INCOMPLETE');
  expect(incomplete.message).toBe(
    'Worker evidence capture failed: TRIAL_CHECKPOINT_INCOMPLETE. Preserve the native evidence.',
  );
  const invalid = trialCheckpointScopeInvalid();
  expect(invalid.code).toBe('TRIAL_CHECKPOINT_SCOPE_INVALID');
  expect(invalid.message).toBe(
    'Worker evidence capture failed: TRIAL_CHECKPOINT_SCOPE_INVALID. Preserve the native evidence.',
  );
});
