import { expect, test, vi } from 'vitest';
import type * as Account from '../../account.ts';
import { loadAccount } from '../../account.ts';
import { ApiHttpError } from '../../client.ts';
import { executeEvaluation } from './execute.ts';
import { refusedBuild } from './refused-build.ts';

vi.mock('../../account.ts', async (original) => ({
  ...(await original<typeof Account>()),
  loadAccount: vi
    .fn()
    .mockRejectedValue(new Error('Invalid arguments must stop before account loading.')),
}));

const account = { profile: 'fixture', allowLoopbackHttp: false };
const evaluationId = '00000000-0000-4000-8000-000000000001';

test('a schema-invalid evaluation ID exits 2 with the invalid-arguments code', async () => {
  const error = await executeEvaluation(account, { evaluation: 'not-a-uuid' }).catch(
    (value: unknown) => value,
  );
  expect.assert(error instanceof Error);
  expect(error).toMatchObject({
    code: 'INVALID_ARGUMENTS',
    exitCode: 2,
    hint: 'Run malm --help or the relevant command --help for valid usage.',
  });
  expect(error.message).toBe('evaluation: Invalid UUID');
  expect(loadAccount).not.toHaveBeenCalled();
});

test.each([
  {
    options: { resume: 'fixture-receipt.json', dryRun: true },
    message:
      'Execute options: Resume only the original request, without new receipt, dry-run, trial, build, commit or branch flags.',
  },
  { options: { trial: [''] }, message: 'trial.0: Too small' },
] satisfies {
  options: Omit<Parameters<typeof executeEvaluation>[1], 'evaluation'>;
  message: string;
}[])(
  'schema-invalid execute options exit 2 with context for $options',
  async ({ options, message }) => {
    const error = await executeEvaluation(account, { ...options, evaluation: evaluationId }).catch(
      (value: unknown) => value,
    );
    expect.assert(error instanceof Error);
    expect(error).toMatchObject({ code: 'INVALID_ARGUMENTS', exitCode: 2 });
    expect(error.message).toContain(message);
    expect(loadAccount).not.toHaveBeenCalled();
  },
);

test.each([
  { name: 'does not know the build field', keys: ['build'], code: 'SERVER_TOO_OLD' },
  { name: 'refuses the build for its own reason', keys: undefined, code: undefined },
])('a server that $name', ({ keys, code }) => {
  const error = new ApiHttpError(400, undefined, {
    code: 'INVALID_REQUEST',
    message: 'Request could not be processed.',
    retryable: false,
    request_id: 'req-1',
    hint: 'Correct the request.',
    details: { fields: [{ path: [], code: 'unrecognized_keys', ...(keys ? { keys } : {}) }] },
  });
  expect(refusedBuild(error, { build: { kind: 'npm' } })?.code).toBe(code);
});
