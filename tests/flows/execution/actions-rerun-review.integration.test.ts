import { sql } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import { enqueueAutomaticTrialAction } from '../../../apps/api/src/evals/executions/controller/capture/receipts.ts';
import { scopeControllerSecrets } from '../../../apps/api/src/evals/executions/controller/credential-gates.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { controller, id, org, trial, useActionsSuite } from './actions.fixture.ts';

describe.skipIf(!dbUrl)('automatic review after a rerun', () => {
  const suite = useActionsSuite();

  test('queues the review of a rerun although the cancelled run left a finished report action', async () => {
    const execution = id(60),
      cancelledRequest = id(160),
      rerunRequest = id(260);
    // The cancelled run ended in its report, which stays in the execution state.
    await suite.insertExecution({
      execution,
      request: cancelledRequest,
      status: 'completed',
      report: true,
      state: 'finished',
    });
    const { admin } = suite;
    await admin.execute(
      sql`UPDATE malm.executions SET config=jsonb_set(config,'{scenarios,0,expectations}','["It lists the items."]'::jsonb) WHERE id=${execution}::uuid`,
    );
    await admin.execute(sql`INSERT INTO malm.execution_requests
      (id,execution_id,org_id,kind,request,resources,request_sha256)
      SELECT ${rerunRequest}::uuid,execution_id,org_id,'rerun',request,resources,${'d'.repeat(64)}
      FROM malm.execution_requests WHERE id=${cancelledRequest}::uuid`);
    await admin.execute(
      sql`UPDATE malm.executions SET current_request_id=${rerunRequest}::uuid WHERE id=${execution}::uuid`,
    );
    const checkpoint = { key: 'captures/rerun.json', sha256: 'e'.repeat(64), bytes: 10 };
    await admin.execute(sql`INSERT INTO malm.attempts
      (org_id,execution_id,trial_id,attempt,request_id,request_sha256,scenario_index,agent_index,
       repetition,status,controller_id,retention_state,checkpoint,capture,released_at)
      VALUES (${org}::uuid,${execution}::uuid,${trial.trial_id},2,${rerunRequest}::uuid,
        ${'d'.repeat(64)},0,0,1,'completed',${controller}::uuid,'released',${JSON.stringify(checkpoint)}::jsonb,
        ${JSON.stringify({
          state: 'applied',
          verified: checkpoint,
          manifest: { redaction_checked: true, attempts: [{ judge_state: {} }] },
          release_receipt_pending: false,
        })}::jsonb,now())`);

    await suite.controllerDb.transaction(async (client) => {
      await scopeControllerSecrets(client, org);
      await enqueueAutomaticTrialAction(client, {
        org_id: org,
        execution_id: execution,
        trial_id: trial.trial_id,
        attempt: 2,
        request_id: rerunRequest,
        controller_id: controller,
      });
    });

    const rows = await admin.execute(
      sql`SELECT request_id,trial_id,attempt,kind,state FROM malm.trial_actions WHERE execution_id=${execution}::uuid`,
    );
    expect(rows.rows).toStrictEqual([
      {
        request_id: rerunRequest,
        trial_id: trial.trial_id,
        attempt: 2,
        kind: 'review',
        state: 'queued',
      },
    ]);
  });
});
