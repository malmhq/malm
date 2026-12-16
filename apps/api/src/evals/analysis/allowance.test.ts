import { expect, test } from 'vitest';
import { assertFinishable } from './allowance.ts';

const id = '11111111-1111-4111-8111-111111111111';
const row = {
  id,
  org_id: id,
  evaluation_id: id,
  execution_id: id,
  reused_analysis_id: null,
  input_sha256: null,
  cancel_requested_at: null,
};

test('a completed analysis without its acknowledged output is refused', () => {
  expect(() => {
    assertFinishable(row, { status: 'completed' });
  }).toThrow(
    expect.objectContaining({
      status: 409,
      code: 'ANALYSIS_OUTPUT_UNAVAILABLE',
      message:
        'Completed analysis requires its exact acknowledged output and no pending cancellation.',
    }),
  );
});

test('an output outside the analysis prefix or frozen input is refused', () => {
  const output = { key: 'other/manifests/x', bytes: 1, sha256: 'a'.repeat(64) };
  for (const finishing of [row, { ...row, input_sha256: 'b'.repeat(64) }]) {
    expect(() => {
      assertFinishable(finishing, { status: 'error', output });
    }).toThrow(
      expect.objectContaining({
        status: 409,
        code: 'ANALYSIS_OUTPUT_INVALID',
        message: 'Analysis output must belong to its analysis prefix and frozen input.',
      }),
    );
  }
});
