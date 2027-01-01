import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import { controllerConfig } from '../../../apps/api/src/evals/executions/controller/config.fixture.ts';
import { claimNewParentAction } from '../../../apps/api/src/evals/executions/controller/parent-claims.ts';
import { endReplacedReleaseExecutions } from '../../../apps/api/src/evals/executions/controller/release-replaced.ts';
import { requeueOwnJobs } from '../../../apps/api/src/evals/executions/controller/requeue-pass.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { controller, id, useActionsSuite } from './actions.fixture.ts';
import { controllerLoop } from './controller-loop.fixture.ts';

const replaced = 'c'.repeat(64);

describe.skipIf(!dbUrl)('a deploy while a run is finishing', () => {
  const suite = useActionsSuite();

  /** One run whose action is still pinned to the release the deploy removed. */
  const deploy = async (number: number, phase: 'trials' | 'report', queuedAttempt = false) => {
    const execution = id(number);
    const { admin } = suite;
    await suite.insertExecution({
      execution,
      request: id(number + 100),
      status: 'completed',
      report: !queuedAttempt,
      queuedAttempt,
      state: 'finished',
    });
    // The report is not published: trials finished, or the report was claimed and then cut off.
    await admin.execute(sql`UPDATE malm.execution_states SET result_head=NULL,checkpoint=NULL,
      action=jsonb_build_object('protocol','controller_execution_action_v1','phase',${phase}::text,
        'state',${phase === 'report' ? 'claimed' : 'finished'}::text,'artifact_sha256',${replaced}::text,
        'scope',jsonb_build_object('org_id',org_id,'evaluation_id',${id(3)}::text,
          'execution_id',execution_id,'request_id',${id(number + 100)}::text,
          'controller_id',${controller}::text,'action_revision',1),
        'resources',jsonb_build_object('concurrency',1,'cpu_millis',500,'memory_mib',768,
          'disk_mib',128,'pids',192,'timeout_seconds',0))
      WHERE execution_id=${execution}::uuid`);

    const directory = await mkdtemp(join(tmpdir(), 'malm-deploy-'));
    const config = controllerConfig({
      CONTROLLER_ID: controller,
      CONTROLLER_STATE_DIRECTORY: directory,
    });
    const loop = controllerLoop({ config, pool: suite.controllerDb, store: suite.store });
    // The new controller's first pass, in the loop's order.
    await requeueOwnJobs(config, suite.controllerDb);
    await endReplacedReleaseExecutions(loop);
    await claimNewParentAction(loop);
    await rm(directory, { recursive: true });

    const [row] = (
      await admin.execute(sql`SELECT e.status,s.action->>'phase' AS phase,s.action->>'state' AS state,
        s.action->>'failure' AS failure,s.action->>'artifact_sha256' AS artifact
        FROM malm.executions e JOIN malm.execution_states s ON s.execution_id=e.id
        WHERE e.id=${execution}::uuid`)
    ).rows;
    return { row, current: config.CONTROLLER_RUNTIME_SHA256 };
  };

  test.each([
    { left: 'the report is still to be made', phase: 'trials' as const, number: 70 },
    { left: 'the report was cut off', phase: 'report' as const, number: 71 },
  ])('makes the report with the current runtime when $left', async ({ phase, number }) => {
    const { row, current } = await deploy(number, phase);
    expect(row).toStrictEqual({
      status: 'finalizing',
      phase: 'report',
      state: 'claimed',
      failure: null,
      artifact: current,
    });
  });

  test('still ends a run that has a trial left', async () => {
    const { row } = await deploy(72, 'trials', true);
    expect(row).toStrictEqual({
      status: 'failed',
      phase: 'report',
      state: 'unknown',
      failure: 'release_replaced',
      artifact: replaced,
    });
  });
});
