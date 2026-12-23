import { expect, test } from 'vitest';
import { harborFailureLine } from './settlement.ts';

test('the skipped launch names the sandbox creation error even when the runtime exited zero', () => {
  const stderr = [
    'noise',
    'sandbox launch failed: SANDBOX_PROVIDER_QUOTA_EXCEEDED: No VM left.',
    'runtime job exited 7: boom',
  ].join('\n');

  expect([
    harborFailureLine({ code: 0, stderr }),
    harborFailureLine({ code: 7, stderr }),
    harborFailureLine({ code: 0, stderr: 'noise' }),
  ]).toStrictEqual([
    'sandbox launch failed: SANDBOX_PROVIDER_QUOTA_EXCEEDED: No VM left.',
    'runtime job exited 7: boom',
    undefined,
  ]);
});
