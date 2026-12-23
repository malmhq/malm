import { describe, expect, test } from 'vitest';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { executionSchema, hostedEvalConfigSchema } from '@malm/eval-contracts';
import {
  claimTrialAttempt,
  withControllerAttempt,
} from '../../../apps/api/src/evals/executions/controller/ownership.ts';
import {
  pendingControllerAttempts,
  readControllerWork,
} from '../../../apps/api/src/evals/executions/controller/work.ts';
import { materializeControllerExecution } from '../../../apps/api/src/evals/executions/controller/materialization.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import {
  config,
  controller,
  id,
  manifest,
  org,
  other,
  otherKey,
  trial,
  useActionsSuite,
} from './actions.fixture.ts';

describe.skipIf(!dbUrl)('organization suspension through HTTP and PostgreSQL', () => {
  const suite = useActionsSuite();
  const { get, insertExecution, stored, expectError } = suite;
  describe('organization suspension', () => {
    const otherEvaluation = id(5);
    const runOperator = (action: 'suspend' | 'resume') => {
      const operator = new URL(suite.policyUrl);
      expect({
        user: operator.username,
        loopback: ['127.0.0.1', '::1', 'localhost'].includes(operator.hostname),
      }).toStrictEqual({ user: 'malm_operator', loopback: true });
      execFileSync(
        process.execPath,
        [
          '--experimental-strip-types',
          join(import.meta.dirname, '../../../apps/api/src/auth/lifecycle/main.ts'),
        ],
        {
          env: {
            POLICY_DATABASE_URL: suite.policyUrl,
            ORG_ID: org,
            ORGANIZATION_ACTION: action,
          },
          timeout: 15000,
          stdio: 'pipe',
        },
      );
    };
    // `pendingControllerAttempts` orders by admission time, which a refused claim still bumps, so
    // compare the work queue by a stable identity instead of admission order.
    const byExecutionThenTrial = (
      attempts: Awaited<ReturnType<typeof pendingControllerAttempts>>,
    ) =>
      attempts.toSorted(
        (left, right) =>
          left.execution_id.localeCompare(right.execution_id) ||
          left.trial_id.localeCompare(right.trial_id),
      );
    const pendingWork = async () =>
      byExecutionThenTrial(await pendingControllerAttempts(suite.controllerDb, controller));

    test('suspending an organization holds queued and claimed work and denies reads; resume restores them, and other organizations are unaffected', async () => {
      const claimedExecution = id(30),
        claimedRequest = id(130),
        queuedExecution = id(31),
        queuedRequest = id(131),
        otherExecution = id(32),
        otherRequest = id(132);
      // The fixture supports the claimed state: one execution is claimed before suspension and a
      // second one stays queued. Both are materialized so only the organization gate can stop them.
      await insertExecution({
        execution: claimedExecution,
        request: claimedRequest,
        status: 'queued',
        queuedAttempt: true,
      });
      await insertExecution({
        execution: queuedExecution,
        request: queuedRequest,
        status: 'queued',
        queuedAttempt: true,
        preparation: true,
      });
      await suite.admin.execute(
        sql`INSERT INTO malm.evaluations(id,org_id,config,inputs,created_by_kind,created_by_id)
        VALUES (${otherEvaluation}::uuid,${other}::uuid,
          ${JSON.stringify(hostedEvalConfigSchema.parse({ ...config, evaluation_id: otherEvaluation }))}::jsonb,
          ${JSON.stringify(manifest)}::jsonb,'api-key','key_other')`,
      );
      await insertExecution({
        execution: otherExecution,
        request: otherRequest,
        status: 'queued',
        queuedAttempt: true,
        preparation: true,
        orgId: other,
        evaluationId: otherEvaluation,
      });

      const claimOf = (execution: string, request: string) => ({
        org_id: org,
        execution_id: execution,
        trial_id: trial.trial_id,
        attempt: 1,
        request_id: request,
        controller_id: controller,
      });
      const queuedClaim = claimOf(queuedExecution, queuedRequest);
      const otherPending = {
        org_id: other,
        execution_id: otherExecution,
        trial_id: trial.trial_id,
        attempt: 1,
        request_id: otherRequest,
        controller_id: controller,
      };
      const claimed = await claimTrialAttempt(
        suite.controllerDb,
        claimOf(claimedExecution, claimedRequest),
      );
      expect.assert(claimed);
      expect(claimed).toStrictEqual({
        org_id: org,
        execution_id: claimedExecution,
        trial_id: trial.trial_id,
        attempt: 1,
        request_id: claimedRequest,
        controller_id: controller,
      });
      expect(await pendingWork()).toStrictEqual(
        byExecutionThenTrial([
          {
            org_id: org,
            execution_id: queuedExecution,
            trial_id: trial.trial_id,
            attempt: 1,
            request_id: queuedRequest,
            controller_id: controller,
          },
          otherPending,
        ]),
      );

      runOperator('suspend');

      try {
        expect(
          (
            await suite.admin.execute(
              sql`SELECT id,status FROM malm.organizations WHERE id IN (${org},${other}) ORDER BY id`,
            )
          ).rows,
        ).toStrictEqual([
          { id: org, status: 'suspended' },
          { id: other, status: 'active' },
        ]);
        // Queued work: it disappears from the claim queue and a direct claim is refused.
        expect(await pendingWork()).toStrictEqual(byExecutionThenTrial([otherPending]));
        expect(await claimTrialAttempt(suite.controllerDb, queuedClaim)).toBeNull();
        expect(
          await materializeControllerExecution(suite.controllerDb, org, queuedExecution),
        ).toBeNull();
        // Claimed work: reads are denied, which is what stops a live runtime.
        await expect(readControllerWork(suite.controllerDb, claimed)).rejects.toMatchObject({
          status: 409,
          code: 'ATTEMPT_NOT_STARTABLE',
          message: 'Trial cannot start under its current ownership or policy.',
        });
        // HTTP reads: the whole organization is denied, while the other organization still reads.
        for (const execution of [claimedExecution, queuedExecution]) {
          expectError(await get(`/v1/orgs/${org}/executions/${execution}`), {
            status: 403,
            code: 'ORG_SUSPENDED',
            message: 'Organization is suspended.',
            hint: 'Check the selected organization and its access status with an administrator.',
          });
        }
        const otherRead = await get(`/v1/orgs/${other}/executions/${otherExecution}`, otherKey);
        expect(otherRead.statusCode, otherRead.body).toBe(200);
        const {
          status_detail: detail,
          live,
          ...otherStatus
        } = executionSchema.parse(otherRead.json());
        expect(otherStatus).toStrictEqual({
          ...(await stored(otherExecution)),
          stage: 'trials',
          stages: {
            trials: { state: 'not_started', done: 0, total: 1, failed: 0 },
            review: { state: 'not_started', done: 0, total: 1, failed: 0 },
            analysis: { state: 'not_started', done: 0, total: 0, failed: 0 },
          },
          verdict: null,
          mark: 'queued',
          failure: null,
          analysis: null,
        });
        expect(detail).toMatchObject({ stage: 'queued', total: 1 });
        expect(live?.scenarios).toStrictEqual([{ scenario_id: 'scenario-0', status: 'queued' }]);
        expect(await pendingWork()).toStrictEqual(byExecutionThenTrial([otherPending]));

        runOperator('resume');

        expect(
          (
            await suite.admin.execute(
              sql`SELECT id,status FROM malm.organizations WHERE id IN (${org},${other}) ORDER BY id`,
            )
          ).rows,
        ).toStrictEqual([
          { id: org, status: 'active' },
          { id: other, status: 'active' },
        ]);
        // Queued work resumes: it is offered again and can be claimed exactly once.
        expect(await pendingWork()).toStrictEqual(
          byExecutionThenTrial([
            otherPending,
            {
              org_id: org,
              execution_id: queuedExecution,
              trial_id: trial.trial_id,
              attempt: 1,
              request_id: queuedRequest,
              controller_id: controller,
            },
          ]),
        );
        expect(await claimTrialAttempt(suite.controllerDb, queuedClaim)).toStrictEqual({
          org_id: org,
          execution_id: queuedExecution,
          trial_id: trial.trial_id,
          attempt: 1,
          request_id: queuedRequest,
          controller_id: controller,
        });
        // Claimed work continues: it may start again.
        expect(
          await withControllerAttempt(suite.controllerDb, claimed, (_client, _row, startable) =>
            Promise.resolve(startable),
          ),
        ).toBe(true);
        expect(await pendingWork()).toStrictEqual(byExecutionThenTrial([otherPending]));
        const resumed = await get(`/v1/orgs/${org}/executions/${claimedExecution}`);
        expect(resumed.statusCode, resumed.body).toBe(200);
        const resumedRead = executionSchema.parse(resumed.json());
        expect.assert(resumedRead.status_detail !== undefined);
        expect(resumedRead).toStrictEqual({
          ...(await stored(claimedExecution)),
          status_detail: resumedRead.status_detail,
          live: resumedRead.live,
          stage: 'trials',
          stages: {
            trials: { state: 'running', done: 0, total: 1, failed: 0 },
            review: { state: 'not_started', done: 0, total: 1, failed: 0 },
            analysis: { state: 'not_started', done: 0, total: 0, failed: 0 },
          },
          verdict: null,
          mark: 'running',
          failure: null,
          analysis: null,
        });
        // Nothing was lost or duplicated: three executions, one attempt each, and the other
        // organization still has its own untouched queued work.
        expect(
          (
            await suite.admin.execute(
              sql`SELECT execution_id,status,count(*)::int AS attempts,
                count(*) FILTER (WHERE controller_id IS NOT NULL)::int AS owned
                FROM malm.attempts
                WHERE execution_id IN (${claimedExecution},${queuedExecution},${otherExecution})
                GROUP BY execution_id,status ORDER BY execution_id`,
            )
          ).rows,
        ).toStrictEqual([
          { execution_id: claimedExecution, status: 'preparing', attempts: 1, owned: 1 },
          { execution_id: queuedExecution, status: 'preparing', attempts: 1, owned: 1 },
          { execution_id: otherExecution, status: 'queued', attempts: 1, owned: 0 },
        ]);
        expect(
          (
            await suite.admin.execute(
              sql`SELECT count(*)::int AS executions FROM malm.executions
                WHERE id IN (${claimedExecution},${queuedExecution},${otherExecution})`,
            )
          ).rows,
        ).toStrictEqual([{ executions: 3 }]);
      } finally {
        // Resume is idempotent: it writes `status='active'` on an already-active organization,
        // so this cannot fail or double-suspend after the explicit resume above. It only guards
        // against a failure leaving the org suspended.
        runOperator('resume');
      }
    });
  });
});
