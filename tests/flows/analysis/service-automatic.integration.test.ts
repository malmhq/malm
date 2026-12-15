import { describe, expect, test } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { canonicalJson, toJsonValue } from '@malm/contracts';
import {
  cancelExecutionAnalyses,
  queueAutomaticAnalysis,
} from '../../../apps/api/src/evals/analysis/admission.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { admin, controller, useAnalysisService } from './service.fixture.ts';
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
});
