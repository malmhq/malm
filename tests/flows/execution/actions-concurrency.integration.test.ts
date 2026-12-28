import { sql } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import { claimTrialWithinBudget } from '../../../apps/api/src/evals/executions/controller/execution-budget.ts';
import { holdTrialFinalization } from '../../../apps/api/src/evals/executions/controller/ownership-release.ts';
import { claimTrialAttempt } from '../../../apps/api/src/evals/executions/controller/ownership.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { controller, id, org, trial, useActionsSuite } from './actions.fixture.ts';

describe.skipIf(!dbUrl)('trial concurrency through PostgreSQL', () => {
  const suite = useActionsSuite();

  test.each([
    // Saving evidence can take a minute; the finished agent must not keep its slot through it.
    { title: 'the next trial starts while it saves evidence', uncertain: false, number: 60 },
    { title: 'a run of unknown outcome keeps its slot', uncertain: true, number: 61 },
  ])('after an agent run ends, $title', async ({ uncertain, number }) => {
    const execution = id(number),
      request = id(number + 100);
    const claim = {
      org_id: org,
      execution_id: execution,
      trial_id: trial.trial_id,
      attempt: 1,
      request_id: request,
      controller_id: controller,
    };
    const next = { ...claim, trial_id: 'scenario-0-coding-agent-0-repeat-2' };
    await suite.insertExecution({ execution, request, status: 'queued', queuedAttempt: true });
    await suite.admin.execute(sql`INSERT INTO malm.attempts
      (org_id,execution_id,trial_id,attempt,request_id,request_sha256,scenario_index,agent_index,
       repetition,status)
      SELECT org_id,execution_id,${next.trial_id},attempt,request_id,request_sha256,scenario_index,
       agent_index,2,status FROM malm.attempts WHERE execution_id=${execution}::uuid`);
    const first = await claimTrialAttempt(suite.controllerDb, claim);
    expect.assert(first);
    // Concurrency is 1, so nothing else starts while the agent runs.
    expect(await claimTrialWithinBudget(suite.controllerDb, next)).toBeNull();

    await holdTrialFinalization(suite.controllerDb, first, { uncertain });

    expect(await claimTrialWithinBudget(suite.controllerDb, next)).toStrictEqual(
      uncertain ? null : next,
    );
  });
});
