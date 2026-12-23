import { sql } from 'drizzle-orm';
import { objectChunkSchema, parseJson } from '@malm/contracts';
import { savedAnalysisSchema } from '@malm/eval-contracts';
import type { ObjectStore } from '@malm/object-storage';
import type { Transaction } from '../../../../database/connection.ts';
import { publicAnalysis, readAnalysis } from '../../../analysis/admission.ts';
import { readAnalysisCheckpoint } from '../../../analysis/artifacts.ts';
import { analysisIdRowSchema, evaluationNameRowSchema } from './analysis.schema.ts';
import type { ReportAnalysis } from '../report-data.ts';

/** The evaluation's name as this run saved it. */
export const readEvaluationName = async (client: Transaction, org: string, execution: string) => {
  const { rows } = await client.execute(
    sql`SELECT config->>'name' AS name FROM malm.executions WHERE org_id=${org} AND id=${execution}`,
  );
  return evaluationNameRowSchema.parse(rows[0]).name;
};

/** The row of the newest completed analysis of a run, and whether the run changed since. */
export const readReportAnalysisRow = async (
  client: Transaction,
  org: string,
  execution: string,
) => {
  const { rows } = await client.execute(
    sql`SELECT id FROM malm.analyses WHERE org_id=${org} AND execution_id=${execution}
      AND status='completed' AND output IS NOT NULL ORDER BY created_at DESC,id DESC LIMIT 1`,
  );
  if (rows.length === 0) {
    return undefined;
  }
  const row = await readAnalysis(client, org, analysisIdRowSchema.parse(rows[0]).id);
  const status = await publicAnalysis(client, row);
  return { row, current: status.is_source_current };
};

export const readReportAnalysisFile = async (
  found: NonNullable<Awaited<ReturnType<typeof readReportAnalysisRow>>>,
  { store, bucket, signal }: { store: ObjectStore; bucket: string; signal: AbortSignal },
): Promise<ReportAnalysis | undefined> => {
  const { manifest, prefix } = await readAnalysisCheckpoint({
    store,
    bucket,
    row: found.row,
    signal,
  });
  const file = manifest.files.find((entry) => entry.path === 'analysis.json');
  if (!file) {
    return undefined;
  }
  const stream = await store.readVerified(
    { bucket, key: `${prefix}/objects/${file.sha256}`, ...file },
    signal,
  );
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.from(objectChunkSchema.parse(chunk)));
  }
  const { output } = savedAnalysisSchema.parse(parseJson(Buffer.concat(chunks).toString('utf8')));
  return output ? { current: found.current, output } : undefined;
};
