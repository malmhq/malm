import {
  executionTrendQuerySchema,
  executionTrendSchema,
  agentModelLabel,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import { cliErrors } from '../../errors.ts';
import type { accountOptionsSchema } from '../account.schema.ts';
import { loadAccount } from '../account.ts';
import { readApiJson } from '../client.ts';
import { executionIdsSchema } from './execution/execution.schema.ts';

export const readTrend = async (
  options: z.infer<typeof accountOptionsSchema>,
  raw: { evaluation: string; limit?: string; execution?: string; baseBranch?: string },
) => {
  const evaluation = executionIdsSchema.shape.evaluation.safeParse(raw.evaluation);
  const given = Object.fromEntries(
    Object.entries({
      limit: raw.limit,
      execution_id: raw.execution,
      base_branch: raw.baseBranch,
    }).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  const query = executionTrendQuerySchema.safeParse(given);
  if (!evaluation.success || !query.success) {
    throw cliErrors.invalidArguments(
      raw.execution === undefined && raw.baseBranch === undefined
        ? 'Use a valid evaluation ID and a --limit from 1 to 30.'
        : 'Use a valid evaluation ID, and --execution with --base-branch and without --limit.',
    );
  }
  const { origin, key, identity } = await loadAccount(options);
  return readApiJson(
    {
      origin,
      key,
      path: `/v1/orgs/${identity.organization.id}/evaluations/${evaluation.data}/trend?${new URLSearchParams(given).toString()}`,
    },
    executionTrendSchema,
    { maxBytes: 16 * 1024 ** 2 },
  );
};

/** The response as label and value rows: each run, then each scenario and agent by run number. */
export const trendFields = ({
  executions,
  series,
  base_execution_id,
}: z.infer<typeof executionTrendSchema>): [string, string][] => {
  const numbers = new Map(executions.map((run, index) => [run.id, String(index + 1)]));
  const counts = (passed: number, failed: number, total: number) =>
    `${String(passed)} passed, ${String(failed)} failed, ${String(total)} total`;
  const rows: [string, string][] = [
    ...executions.map((run): [string, string] => [
      `Run ${numbers.get(run.id) ?? ''}`,
      [
        run.id,
        run.created_at,
        `version ${run.product_version ?? '-'}`,
        ...(run.branch ? [`branch ${run.branch}`] : []),
        ...(run.commit ? [`commit ${run.commit}`] : []),
        ...(run.id === base_execution_id ? ['base'] : []),
        `revision ${String(run.evaluation_revision ?? '-')}`,
        counts(run.trials_passed, run.trials_failed, run.trials_total),
      ].join(' · '),
    ]),
    ...series.flatMap(({ scenario_id, harness, model, host, points }) =>
      points.map((point): [string, string] => [
        scenario_id,
        `${harness} ${agentModelLabel({ model, host })} · run ${numbers.get(point.execution_id) ?? ''} · ${counts(point.passed, point.failed, point.total)}`,
      ]),
    ),
  ];
  // Names come from the user's eval.json; keep control characters off the terminal.
  return rows.map(([label, value]) => [
    label.replaceAll(/\p{Cc}/gu, ' '),
    value.replaceAll(/\p{Cc}/gu, ' '),
  ]);
};
