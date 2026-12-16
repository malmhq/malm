import { describe, expect, test } from 'vitest';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { id, org, trial, useActionsSuite } from './actions.fixture.ts';

describe.skipIf(!dbUrl)('saved execution actions through HTTP and PostgreSQL', () => {
  const suite = useActionsSuite();
  const { post, insertExecution, stored, expectError } = suite;
  describe('saved actions', () => {
    const gradeBody = (baseline: string, request: string) => ({
      request_id: request,
      expected_revision: 1,
      baseline_sha256: baseline,
      trials: [{ trial_id: trial.trial_id, attempt: 1 }],
    });

    test('rejects a different body under an accepted saved request id', async () => {
      const execution = id(26),
        request = id(126),
        executeRequest = id(226);
      const report = await insertExecution({
        execution,
        request: executeRequest,
        status: 'completed',
        report: true,
        state: 'finished',
      });
      expect.assert(report);
      const path = `/v1/orgs/${org}/executions/${execution}/grade`;
      expect((await post(path, gradeBody(report.ref.sha256, request))).statusCode).toBe(202);
      const accepted = await stored(execution);

      const conflict = await post(path, gradeBody('f'.repeat(64), request));
      expectError(conflict, {
        status: 409,
        code: 'EXECUTION_REQUEST_CONFLICT',
        message: 'Request ID already belongs to different work.',
        hint: 'Read the current resource and revision, then reconcile the same request before changing it.',
      });
      expect(await stored(execution)).toStrictEqual(accepted);
    });
  });
});
