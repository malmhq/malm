import { executionTrendQuerySchema, executionTrendSchema } from '@malm/eval-contracts';
import type { z } from 'zod';
import { cliErrors } from '../../errors.ts';
import type { accountOptionsSchema } from '../account.schema.ts';
import { loadAccount } from '../account.ts';
import { readApiJson } from '../client.ts';
import { executionIdsSchema } from './execution/execution.schema.ts';

export const readTrend = async (
  options: z.infer<typeof accountOptionsSchema>,
  raw: { evaluation: string; limit?: string },
) => {
  const evaluation = executionIdsSchema.shape.evaluation.safeParse(raw.evaluation);
  const query = executionTrendQuerySchema.safeParse(raw.limit ? { limit: raw.limit } : {});
  if (!evaluation.success || !query.success) {
    throw cliErrors.invalidArguments('Use a valid evaluation ID and a --limit from 1 to 30.');
  }
  const { origin, key, identity } = await loadAccount(options);
  return readApiJson(
    {
      origin,
      key,
      path: `/v1/orgs/${identity.organization.id}/evaluations/${evaluation.data}/trend?limit=${String(query.data.limit)}`,
    },
    executionTrendSchema,
    { maxBytes: 16 * 1024 ** 2 },
  );
};

// Names come from the user's eval.json; keep control characters off the terminal.
const printable = (value: string) => value.replaceAll(/\p{Cc}/gu, ' ');

/** The response as two tables: the runs, then each scenario and agent by run number. */
export const trendTables = ({ executions, series }: z.infer<typeof executionTrendSchema>) => {
  const numbers = new Map(executions.map((run, index) => [run.id, String(index + 1)]));
  return [
    [
      ['Run', 'Execution', 'Created', 'Version', 'Revision', 'Passed', 'Failed', 'Total'],
      ...executions.map((run) => [
        numbers.get(run.id) ?? '',
        run.id,
        run.created_at,
        printable(run.product_version ?? '-'),
        String(run.evaluation_revision ?? '-'),
        String(run.trials_passed),
        String(run.trials_failed),
        String(run.trials_total),
      ]),
    ],
    [
      ['Scenario', 'Agent', 'Model', 'Run', 'Passed', 'Failed', 'Total'],
      ...series.flatMap(({ scenario_id, kind, model, points }) =>
        points.map((point) => [
          printable(scenario_id),
          printable(kind),
          printable(model),
          numbers.get(point.execution_id) ?? '',
          String(point.passed),
          String(point.failed),
          String(point.total),
        ]),
      ),
    ],
  ];
};
