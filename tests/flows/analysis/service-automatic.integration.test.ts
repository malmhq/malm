import { describe, expect, test } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { canonicalJson, toJsonValue } from '@malm/contracts';
import {
  cancelExecutionAnalyses,
  queueAutomaticAnalysis,
} from '../../../apps/api/src/evals/analysis/admission.ts';
import {
  analysisControllerScope,
  analysisReadyCancelledMessage,
  claimAnalysis,
  finishAnalysis,
  grantAnalysisTransfer,
  pendingAnalyses,
  reserveAnalysisPublication,
} from '../../../apps/api/src/evals/analysis/controller.ts';
import { controllerConfig } from '../../../apps/api/src/evals/executions/controller/config.fixture.ts';
import { requeueAnalysis } from '../../../apps/api/src/evals/executions/controller/requeue-analysis.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { planLoginNeedsSignIn, savePlanLogin } from '../../support/plan-login.fixture.ts';
import { admin, controller, directory, useAnalysisService } from './service.fixture.ts';
import { seed, insertAttempt, type Seeded } from './service.seed.fixture.ts';

/** The report commit's call: the controller role, scoped to the execution's organization. */
const queue = (fixture: Seeded, report: unknown = fixture.source) =>
  controller.transaction(async (client) => {
    await client.execute(sql`SELECT set_config('malm.org_id', ${fixture.org}, true)`);
    await queueAutomaticAnalysis(client, report);
  });

const analyses = async (fixture: Seeded) =>
  (
    await admin.execute(
      sql`SELECT request_id,reviewer_index,reviewer_agent,status,replaces_existing
      FROM malm.analyses WHERE execution_id=${fixture.execution}`,
    )
  ).rows;

const saveEvidence = async (fixture: Seeded) => {
  const entry = fixture.input.trials[0]?.entry;
  expect.assert(entry);
  await insertAttempt(fixture, {
    trial_id: entry.trial_id,
    attempt: entry.attempt,
    checkpoint_sha256: fixture.native.hash,
  });
};

const claimedAnalysis = async () => {
  const fixture = await seed();
  await saveEvidence(fixture);
  await queue(fixture);
  const row = (await pendingAnalyses(controller)).find((pending) => pending.org_id === fixture.org);
  expect.assert(row);
  const controllerId = randomUUID();
  await claimAnalysis(controller, row, { controllerId, artifact: 'f'.repeat(64) });
  return { org: fixture.org, scope: analysisControllerScope(row, controllerId) };
};

/** Run `work` while two other sessions hold the organization's shared lock, as trials do. */
const whileOrganizationShared = async (org: string, work: () => Promise<void>) => {
  const release = Promise.withResolvers<undefined>();
  const holders = [0, 1].map(() => {
    const locked = Promise.withResolvers<undefined>();
    const done = admin.transaction(async (client) => {
      await client.execute(sql`SELECT id FROM malm.organizations WHERE id=${org} FOR SHARE`);
      locked.resolve(undefined);
      await release.promise;
    });
    return { locked: locked.promise, done };
  });
  try {
    await Promise.all(holders.map((holder) => holder.locked));
    await work();
  } finally {
    release.resolve(undefined);
    await Promise.all(holders.map((holder) => holder.done));
  }
};

describe.skipIf(!dbUrl)('automatic analysis after the report commit', () => {
  useAnalysisService();
  test('queues one analysis by the first agent, once', async () => {
    const fixture = await seed();
    await saveEvidence(fixture);
    await queue(fixture);
    await queue(fixture);
    expect(await analyses(fixture)).toStrictEqual([
      {
        request_id: fixture.source.manifest.request_id,
        reviewer_index: 0,
        reviewer_agent: fixture.source.config.agents.trials[0],
        status: 'queued',
        replaces_existing: false,
      },
    ]);
  });

  test('queues nothing without saved trial evidence', async () => {
    const fixture = await seed();
    await queue(fixture);
    expect(await analyses(fixture)).toStrictEqual([]);
    const entry = fixture.input.trials[0]?.entry;
    expect.assert(entry);
    await insertAttempt(fixture, {
      trial_id: entry.trial_id,
      attempt: entry.attempt,
      status: 'failed',
      capture: 'none',
    });
    await queue(fixture);
    expect(await analyses(fixture)).toStrictEqual([]);
  });

  test('queues nothing, without failing, for a report analysis cannot read', async () => {
    const fixture = await seed();
    await saveEvidence(fixture);
    await queue(fixture, {
      ...fixture.source,
      manifest: { ...fixture.source.manifest, redaction_checked: false },
    });
    expect(await analyses(fixture)).toStrictEqual([]);
  });

  test('queues nothing for a cancelled execution', async () => {
    const fixture = await seed();
    await saveEvidence(fixture);
    await admin.execute(
      sql`UPDATE malm.executions SET cancel_requested_at=clock_timestamp() WHERE id=${fixture.execution}`,
    );
    await queue(fixture);
    expect(await analyses(fixture)).toStrictEqual([]);
  });

  test('a new report replaces the analysis and asks the old one to cancel; a retried commit adds nothing', async () => {
    const fixture = await seed();
    await saveEvidence(fixture);
    await queue(fixture);
    const manifest = { ...fixture.source.manifest, request_id: randomUUID() };
    const rerun = {
      ...fixture.source,
      manifest,
      checkpoint: {
        ...fixture.source.checkpoint,
        sha256: canonicalJson(toJsonValue(manifest)).hash,
      },
    };
    await queue(fixture, rerun);
    await queue(fixture, rerun);
    const rows = (
      await admin.execute(
        sql`SELECT request_id,status,cancel_requested_at IS NOT NULL AS cancel_requested
        FROM malm.analyses WHERE execution_id=${fixture.execution} ORDER BY created_at,id`,
      )
    ).rows;
    expect(rows).toStrictEqual([
      {
        request_id: fixture.source.manifest.request_id,
        status: 'queued',
        cancel_requested: true,
      },
      { request_id: rerun.manifest.request_id, status: 'queued', cancel_requested: false },
    ]);
  });

  test('cancelling the execution asks its running analysis to stop and reports it, repeatably', async () => {
    const fixture = await seed();
    await saveEvidence(fixture);
    await queue(fixture);
    const cancel = () =>
      fixture.tenant((client) => cancelExecutionAnalyses(client, fixture.org, fixture.execution));
    expect(await cancel()).toHaveLength(1);
    const [row] = (
      await admin.execute(
        sql`SELECT cancel_requested_at IS NOT NULL AS cancel_requested FROM malm.analyses WHERE execution_id=${fixture.execution}`,
      )
    ).rows;
    expect(row).toStrictEqual({ cancel_requested: true });
    expect(await cancel()).toHaveLength(1);
  });

  test.each([
    'Failed to refresh token status=400 Bad Request',
    'unexpected status 401 Unauthorized: session ended',
  ])('an analyst refused by its plan marks the login: %s', async (refusal) => {
    const { org, scope } = await claimedAnalysis();
    await savePlanLogin(admin, org, 'chatgpt-plan');
    await admin.execute(
      sql`UPDATE malm.analyses SET reviewer_agent=jsonb_set(reviewer_agent,'{auth}','{"kind":"chatgpt-plan"}')
        WHERE id=${scope.request_id}`,
    );
    await finishAnalysis(controller, scope, {
      status: 'error',
      message: `Analysis failed. Cause: ${refusal}`,
    });
    expect(await planLoginNeedsSignIn(admin, org)).toBe(true);
  });

  test('grants and reserves while other sessions share the organization lock', async () => {
    const { org, scope } = await claimedAnalysis();
    await whileOrganizationShared(org, async () => {
      await grantAnalysisTransfer(controller, scope, { bytes: 10, operations: 1 });
      await reserveAnalysisPublication(controller, scope, { bytes: 20, operations: 2 });
    });
    const rows = (
      await admin.execute(
        sql`SELECT bytes::int,operations::int,reserved_bytes::int,reserved_operations::int
        FROM malm.analyses WHERE id=${scope.request_id}`,
      )
    ).rows;
    expect(rows).toStrictEqual([
      { bytes: 10, operations: 1, reserved_bytes: 20, reserved_operations: 2 },
    ]);
  });

  test.each([
    {
      name: 'an unfinished analysis is queued again from the start',
      before: sql`bytes=10`,
      after: { status: 'queued', held: false, released: false, message: null, bytes: 0 },
    },
    {
      name: 'a cancelled analysis ends cancelled',
      before: sql`bytes=10,cancel_requested_at=clock_timestamp()`,
      after: {
        status: 'cancelled',
        held: true,
        released: true,
        message: analysisReadyCancelledMessage,
        bytes: 10,
      },
    },
    {
      name: 'a published analysis keeps its output and is released',
      before: sql`bytes=10,status='completed',message='kept',output=${toJsonValue({
        key: 'fixture/output',
        sha256: 'b'.repeat(64),
        bytes: 1,
      })}::jsonb`,
      after: { status: 'completed', held: true, released: true, message: 'kept', bytes: 10 },
    },
  ])('requeue: $name, once', async ({ before, after }) => {
    const { org, scope } = await claimedAnalysis();
    await admin.execute(
      sql`UPDATE malm.analyses SET reserved_bytes=20,reserved_operations=2,${before} WHERE id=${scope.request_id}`,
    );
    const config = controllerConfig({ CONTROLLER_STATE_DIRECTORY: directory });
    const requeue = () =>
      requeueAnalysis(config, controller, { org_id: org, analysis_id: scope.request_id });
    expect(await requeue()).toBe(true);
    const { rows } = await admin.execute(
      sql`SELECT status,controller_id IS NOT NULL AS held,released_at IS NOT NULL AS released,message,bytes::int,
        reserved_bytes::int,reserved_operations::int FROM malm.analyses WHERE id=${scope.request_id}`,
    );
    expect(rows).toStrictEqual([{ ...after, reserved_bytes: 0, reserved_operations: 0 }]);
    expect(await requeue()).toBe(false);
  });
});
