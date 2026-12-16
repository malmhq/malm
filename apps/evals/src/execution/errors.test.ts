import { expect, test } from 'vitest';
import { describeExecutionError, evalErrors, EvaluationError } from './errors.ts';
import { executionFailures } from './errors.catalogue.ts';

test('the runtime execution failure code names no internal runtime product', () => {
  expect(evalErrors.executionFailed('execution', 'e1', '/run').code).toBe('EVAL_EXECUTION_FAILED');
});

const fallback = evalErrors.executionFailed('execution', 'e1', '/run');

test('a plain error keeps its message as context detail', () => {
  const message = 'The runtime exited unsuccessfully (runtime job exited 1: boom).';
  expect(describeExecutionError(new Error(message), fallback)).toStrictEqual({
    ...fallback,
    context: { ...fallback.context, detail: message },
  });
});

test('the context detail is redacted and capped at 512 characters', () => {
  const { context } = describeExecutionError(
    new Error('runtime job exited 1: api_key=sk-live-123 ' + 'x'.repeat(600)),
    fallback,
  );
  expect(context?.detail).toHaveLength(512);
  expect(context?.detail).toContain('api_key=[redacted]');
  expect(context?.detail).not.toContain('sk-live-123');
});

test('a coded error keeps its own code and gains the fallback context', () => {
  expect(
    describeExecutionError(new EvaluationError(executionFailures.trialIdentityMismatch), fallback),
  ).toStrictEqual({ ...executionFailures.trialIdentityMismatch, context: fallback.context });
});

test('a coded error message is redacted and capped at 4096 characters', () => {
  const { message } = describeExecutionError(
    new EvaluationError({
      ...executionFailures.trialIdentityMismatch,
      message: 'docker failed api_key=sk-live-123 ' + 'x'.repeat(5000),
    }),
    fallback,
  );
  expect(message).toHaveLength(4096);
  expect(message).toContain('api_key=[redacted]');
  expect(message).not.toContain('sk-live-123');
});
