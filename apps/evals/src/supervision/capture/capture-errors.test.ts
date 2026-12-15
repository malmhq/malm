import { expect, test } from 'vitest';
import { trialCheckpointIncomplete, trialCheckpointScopeInvalid } from './capture.schema.ts';

test('capture errors name their code and the evidence to preserve', () => {
  const incomplete = trialCheckpointIncomplete();
  expect(incomplete.code).toBe('TRIAL_CHECKPOINT_INCOMPLETE');
  expect(incomplete.message).toBe(
    'Worker evidence capture failed: TRIAL_CHECKPOINT_INCOMPLETE. Preserve the native evidence.',
  );
  const invalid = trialCheckpointScopeInvalid('grading');
  expect(invalid.code).toBe('TRIAL_CHECKPOINT_SCOPE_INVALID');
  expect(invalid.message).toBe(
    'Worker evidence capture failed: TRIAL_CHECKPOINT_SCOPE_INVALID during grading. Preserve the native evidence.',
  );
});
