import { describe, expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { statusDetailExecutionSchema } from '../../../apps/api/src/evals/executions/history/status.schema.ts';
import { readExecutionStatus } from '../../../apps/api/src/evals/executions/history/execution-status.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { admin, useAnalysisService } from './service.fixture.ts';
import { seed } from './service.seed.fixture.ts';

describe.skipIf(!dbUrl)('a failed analysis on the execution status', () => {
  useAnalysisService();
  test('shows the saved cause and the way to retry, not a generic message', async () => {
    const fixture = await seed();
    const cause = 'Analysis failed. Cause: the analyst could not read the trial evidence.';
    await admin.execute(sql`INSERT INTO malm.analyses(org_id,execution_id,request_id,request_sha256,
      source,reviewer_index,reviewer_agent,status,message)
      VALUES (${fixture.org}::uuid,${fixture.execution}::uuid,${fixture.request.request_id}::uuid,
        ${'a'.repeat(64)},${'{"kind":"baseline"}'}::jsonb,0,${'{}'}::jsonb,'error',${cause})`);
    const status = await fixture.tenant(async (client) => {
      // The status read needs only these execution fields; the seeded selection is the analysis input's shape.
      const execution = statusDetailExecutionSchema.parse({
        id: fixture.execution,
        org_id: fixture.org,
        evaluation_id: fixture.evaluation,
        status: 'completed',
        cancel_requested_at: null,
        selected_trials: [],
        work_request: {
          request_id: fixture.request.request_id,
          request_hash: 'a'.repeat(64),
          action_revision: 1,
          state: 'finished',
          requested_by: { kind: 'api-key', id: 'fixture' },
          requested_at: '2026-01-01T00:00:00.000Z',
          action: 'execute',
        },
      });
      return readExecutionStatus(client, {
        org: fixture.org,
        evaluation: fixture.evaluation,
        execution,
      });
    });
    expect(status.analysis).toMatchObject({ state: 'error', error: cause, step: null });
    expect(status.failure).toStrictEqual({
      stage: 'analysis',
      code: 'ANALYSIS_FAILED',
      message: cause,
      next: `Run malm execution render --evaluation ${fixture.evaluation} --execution ${fixture.execution} to regenerate the report; a new report starts a new analysis.`,
    });
  });

  test('an unfinished one shows its step and when it changed, and no error', async () => {
    const fixture = await seed();
    await admin.execute(sql`INSERT INTO malm.analyses(org_id,execution_id,request_id,request_sha256,
      source,reviewer_index,reviewer_agent,status,message,updated_at)
      VALUES (${fixture.org}::uuid,${fixture.execution}::uuid,${fixture.request.request_id}::uuid,
        ${'a'.repeat(64)},${'{"kind":"baseline"}'}::jsonb,0,${'{}'}::jsonb,'preparing',
        'building_image','2026-12-24T01:02:03.000Z')`);
    const status = await fixture.tenant(async (client) => {
      // The status read needs only these execution fields; the seeded selection is the analysis input's shape.
      const execution = statusDetailExecutionSchema.parse({
        id: fixture.execution,
        org_id: fixture.org,
        evaluation_id: fixture.evaluation,
        status: 'completed',
        cancel_requested_at: null,
        selected_trials: [],
        work_request: {
          request_id: fixture.request.request_id,
          request_hash: 'a'.repeat(64),
          action_revision: 1,
          state: 'finished',
          requested_by: { kind: 'api-key', id: 'fixture' },
          requested_at: '2026-01-01T00:00:00.000Z',
          action: 'execute',
        },
      });
      return readExecutionStatus(client, {
        org: fixture.org,
        evaluation: fixture.evaluation,
        execution,
      });
    });
    expect(status.analysis).toMatchObject({
      state: 'preparing',
      step: 'building_image',
      updated_at: '2026-12-24T01:02:03.000Z',
      error: null,
    });
    expect(status.failure).toBeNull();
  });
});
