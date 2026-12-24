import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import { controllerExecutionActionSchema } from '@malm/eval-contracts';
import { controllerConfig } from '../../../apps/api/src/evals/executions/controller/config.fixture.ts';
import { launchParentAction } from '../../../apps/api/src/evals/executions/controller/parent-jobs.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { controller, evaluation, id, org, useActionsSuite } from './actions.fixture.ts';
import { controllerLoop } from './controller-loop.fixture.ts';

describe.skipIf(!dbUrl)('a report that cannot be built', () => {
  const suite = useActionsSuite();

  /** One report job that fails; `earlier` is how often it has already failed. */
  const failReport = async (number: number, earlier: number, cancelled: boolean) => {
    const execution = id(number);
    const request = id(number + 100);
    const { admin } = suite;
    await suite.insertExecution({ execution, request, status: 'completed', state: 'finished' });
    await admin.execute(
      sql`UPDATE malm.executions SET status='finalizing',
        cancel_requested_at=CASE WHEN ${cancelled} THEN clock_timestamp() END,
        cancel_requested_by_kind=CASE WHEN ${cancelled} THEN 'api-key' END,
        cancel_requested_by_id=CASE WHEN ${cancelled} THEN 'key_test' END
        WHERE id=${execution}::uuid`,
    );
    const directory = await mkdtemp(join(tmpdir(), 'malm-report-'));
    const config = controllerConfig({
      CONTROLLER_ID: controller,
      CONTROLLER_STATE_DIRECTORY: directory,
    });
    const action = controllerExecutionActionSchema.parse({
      protocol: 'controller_execution_action_v1',
      scope: {
        org_id: org,
        evaluation_id: evaluation,
        execution_id: execution,
        request_id: request,
        controller_id: controller,
        action_revision: 1,
      },
      phase: 'report',
      state: 'claimed',
      artifact_sha256: config.CONTROLLER_RUNTIME_SHA256,
      resources: {
        concurrency: 1,
        cpu_millis: 500,
        memory_mib: 768,
        disk_mib: 128,
        pids: 192,
        timeout_seconds: 0,
      },
      report: {
        before_ordinal: 0,
        head: null,
        final_checkpoint: null,
        entries: 0,
        bytes: 0,
        operations: 0,
        inflight: null,
      },
    });
    await admin.execute(sql`UPDATE malm.execution_states SET result_head=NULL,checkpoint=NULL,
      action=${JSON.stringify(action)}::jsonb WHERE execution_id=${execution}::uuid`);

    // This host has no installed controller release, so every report job fails.
    const loop = controllerLoop({ config, pool: suite.controllerDb, store: suite.store });
    loop.automaticReviewFailures.set(`parent:${execution}`, earlier);
    launchParentAction(loop, action);
    await Promise.all(loop.parentJobs.values());
    await rm(directory, { recursive: true });

    const [row] = (
      await admin.execute(sql`SELECT e.status,s.action->>'phase' AS phase,s.action->>'state' AS state,
        s.action->>'failure' AS failure,s.action->'failure_cause'->>'next' AS next
        FROM malm.executions e JOIN malm.execution_states s ON s.execution_id=e.id
        WHERE e.id=${execution}::uuid`)
    ).rows;
    return row;
  };

  test('runs again after one failure', async () => {
    expect(await failReport(60, 0, false)).toStrictEqual({
      status: 'finalizing',
      phase: 'trials',
      state: 'finished',
      failure: null,
      next: null,
    });
  });

  test('ends the run as failed, with a next step, after the last attempt', async () => {
    expect(await failReport(61, 29, false)).toStrictEqual({
      status: 'failed',
      phase: 'report',
      state: 'unknown',
      failure: 'report_evidence_unavailable',
      next: 'Run the evaluation again with malm eval execute. If it fails again, ask the server operator for the controller diagnostic receipt.',
    });
  });

  test('ends a cancelled run at its first failure', async () => {
    expect(await failReport(62, 0, true)).toStrictEqual({
      status: 'cancelled',
      phase: 'report',
      state: 'unknown',
      failure: 'report_evidence_unavailable',
      next: null,
    });
  });
});
