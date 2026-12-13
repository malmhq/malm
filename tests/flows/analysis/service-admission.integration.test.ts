import { describe, expect, test } from 'vitest';
import { v4 as randomUUID } from 'uuid';
import { sql } from 'drizzle-orm';
import {
  admitAnalysis,
  cancelAnalysis,
  readAnalysis,
} from '../../../apps/api/src/evals/analysis/admission.ts';
import {
  analysisControllerScope,
  claimAnalysis,
  freezeAnalysisInput,
  finishAnalysis,
} from '../../../apps/api/src/evals/analysis/controller.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { admin, api, controller, operator, useAnalysisService } from './service.fixture.ts';
import { seed, executionRows } from './service.seed.fixture.ts';

describe.skipIf(!dbUrl)(
  'analysis with actual PostgreSQL roles and finite model HTTP: admission and cancellation',
  () => {
    useAnalysisService();
    test('idempotency, tenant isolation, stale previews and cancellation leave source rows unchanged', async () => {
      const fixture = await seed();
      const original = await executionRows(fixture);
      const accepted = await fixture.tenant((client) =>
        admitAnalysis(client, fixture.org, fixture.source, fixture.request, fixture.selection),
      );
      const replayed = await fixture.tenant((client) =>
        admitAnalysis(client, fixture.org, fixture.source, fixture.request, fixture.selection),
      );
      expect(replayed).toStrictEqual(accepted);
      await expect(
        fixture.tenant((client) =>
          admitAnalysis(
            client,
            fixture.org,
            fixture.source,
            { ...fixture.request, replaces_existing: true },
            fixture.selection,
          ),
        ),
      ).rejects.toMatchObject({ code: 'ANALYSIS_REQUEST_CONFLICT' });
      await expect(
        fixture.tenant((client) =>
          admitAnalysis(
            client,
            fixture.org,
            fixture.source,
            {
              ...fixture.request,
              request_id: randomUUID(),
              settings_sha256: '0'.repeat(64),
            },
            fixture.selection,
          ),
        ),
      ).rejects.toMatchObject({ code: 'ANALYSIS_SOURCE_STALE' });
      expect(
        (
          await api.transaction(async (tx) => {
            await tx.execute(sql`SELECT set_config('malm.org_id', ${randomUUID()}, true)`);
            return tx.execute(sql`SELECT id FROM malm.analyses`);
          })
        ).rows,
      ).toStrictEqual([]);
      await expect(
        operator.transaction(async (tx) => {
          await tx.execute(sql`SELECT set_config('malm.org_id', ${fixture.org}, true)`);
          await tx.execute(sql`UPDATE malm.analyses SET status='running'`);
        }),
      ).rejects.toMatchObject({ cause: { code: '42501' } });
      const row = await fixture.tenant((client) => readAnalysis(client, fixture.org, accepted.id));
      await fixture.tenant((client) => cancelAnalysis(client, row));
      const claimed = await claimAnalysis(controller, row, fixture.controller, 'f'.repeat(64));
      expect.assert(claimed);
      const scope = analysisControllerScope(claimed, fixture.controller);
      const entry = fixture.input.trials[0]?.entry;
      expect.assert(entry);
      await expect(
        freezeAnalysisInput(
          controller,
          { ...scope, controller_id: randomUUID() },
          'b'.repeat(64),
          entry,
        ),
      ).rejects.toMatchObject({ code: 'ANALYSIS_OWNER_LOST' });
      await finishAnalysis(controller, scope, { status: 'cancelled' });
      expect(await executionRows(fixture)).toStrictEqual(original);
    });
    test('organization status alone gates admission without a watcher freshness write', async () => {
      const fixture = await seed();
      await admin.execute(
        sql`UPDATE malm.organizations SET status='suspended' WHERE id=${fixture.org}`,
      );
      await expect(
        fixture.tenant((client) =>
          admitAnalysis(client, fixture.org, fixture.source, fixture.request, fixture.selection),
        ),
      ).rejects.toMatchObject({ code: 'ORG_SUSPENDED' });
      await expect(
        operator.transaction(async (client) => {
          await client.execute(sql`SELECT set_config('malm.org_id', ${randomUUID()}, true)`);
          return admitAnalysis(
            client,
            fixture.org,
            fixture.source,
            fixture.request,
            fixture.selection,
          );
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(
        (
          await admin.execute(
            sql`SELECT count(*)::int AS count FROM malm.analyses WHERE org_id=${fixture.org}`,
          )
        ).rows,
      ).toStrictEqual([{ count: 0 }]);
      await admin.execute(
        sql`UPDATE malm.organizations SET status='active' WHERE id=${fixture.org}`,
      );
      const accepted = await fixture.tenant((client) =>
        admitAnalysis(client, fixture.org, fixture.source, fixture.request, fixture.selection),
      );
      expect(accepted.id).not.toBe(fixture.request.request_id);
      expect(
        (
          await admin.execute(
            sql`SELECT count(*)::int AS count FROM malm.analyses WHERE org_id=${fixture.org}`,
          )
        ).rows,
      ).toStrictEqual([{ count: 1 }]);
    });
  },
);
