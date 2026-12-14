import { describe, expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import {
  admitAnalysis,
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

const saveEvidence = async (fixture: Seeded, retention_state?: string) => {
  const entry = fixture.input.trials[0]?.entry;
  expect.assert(entry);
  await insertAttempt(fixture, {
    trial_id: entry.trial_id,
    attempt: entry.attempt,
    checkpoint_sha256: fixture.native.hash,
    ...(retention_state ? { retention_state } : {}),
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
        reviewer_agent: fixture.source.config.agents[0],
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

  test('queues nothing when the only evidence was lost', async () => {
    const fixture = await seed();
    await saveEvidence(fixture, 'lost');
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

  test('queues nothing when the execution already has an analysis', async () => {
    const fixture = await seed();
    await saveEvidence(fixture);
    await fixture.tenant((client) =>
      admitAnalysis(client, fixture.org, fixture.source, fixture.request, fixture.selection),
    );
    await queue(fixture);
    expect((await analyses(fixture)).map((row) => row['request_id'])).toStrictEqual([
      fixture.request.request_id,
    ]);
  });
});
