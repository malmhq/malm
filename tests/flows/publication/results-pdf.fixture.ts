import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { canonicalJson, parseJson, sha256, toJsonValue } from '@malm/contracts';
import {
  analysisCheckpointSchema,
  analysisSourceIdentity,
  controllerExecutionCheckpointSchema,
  controllerExecutionResultHeadSchema,
  hostedEvalConfigSchema,
  savedAnalysisSchema,
} from '@malm/eval-contracts';
import type { ObjectStore } from '@malm/object-storage';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { Readable } from 'node:stream';
import { linkAnnotationSchema } from './results-pdf.schema.ts';
import { analysisSourceCheckpointSchema } from '../../../apps/api/src/evals/analysis/analysis.schema.ts';
import { analysisPrefix } from '../../../apps/api/src/evals/analysis/artifacts.ts';
import type { Database } from '../../../apps/api/src/database/connection.ts';

/** The text of each page, the height of each piece of text, and every link target. */
export const readPdf = async (response: Response) => {
  const document = await getDocument({ data: new Uint8Array(await response.arrayBuffer()) })
    .promise;
  const pages = [];
  const links: string[] = [];
  for (let number = 1; number <= document.numPages; number += 1) {
    const page = await document.getPage(number);
    const { items } = await page.getTextContent();
    const texts = items.flatMap((item) =>
      'str' in item && item.str.trim() ? [{ text: item.str, y: Number(item.transform[5]) }] : [],
    );
    pages.push(texts);
    for (const annotation of await page.getAnnotations()) {
      links.push(linkAnnotationSchema.parse(annotation).url);
    }
  }
  const text = pages
    .flatMap((page) => page.map((item) => item.text))
    .join(' ')
    .replaceAll(/\s+/gu, ' ');
  return { pages, links, text };
};

/** Seeds what a finished, released analysis of the run leaves behind, with one finding. */
export const seedAnalysis = async ({
  admin,
  store,
  bucket,
  run,
}: {
  admin: Database;
  store: ObjectStore;
  bucket: string;
  run: { orgId: string; evaluationId: string; executionId: string; requestId: string };
}) => {
  const { rows } = await admin.execute(
    sql`SELECT s.result_head, e.config FROM malm.execution_states s
      JOIN malm.executions e ON e.id=s.execution_id WHERE e.id=${run.executionId}::uuid`,
  );
  const head = controllerExecutionResultHeadSchema.parse(rows[0]?.['result_head']);
  const config = hostedEvalConfigSchema.parse(rows[0]?.['config']);
  const source = analysisSourceCheckpointSchema.parse({
    checkpoint: head.checkpoint,
    manifest: await store.readJson(
      { bucket, key: head.checkpoint.key },
      controllerExecutionCheckpointSchema,
    ),
    config,
  });
  const identity = analysisSourceIdentity(source);
  const id = randomUUID();
  const prefix = analysisPrefix(
    { org_id: run.orgId, evaluation_id: run.evaluationId, execution_id: run.executionId },
    id,
  );
  const hashes = { input_sha256: 'b'.repeat(64), settings_sha256: 'c'.repeat(64) };
  const analysis = Buffer.from(
    JSON.stringify(
      savedAnalysisSchema.parse({
        analysis_id: id,
        source_sha256: identity.sha256,
        settings_sha256: hashes.settings_sha256,
        generated_at: '2026-11-01T00:00:00.000Z',
        reviewer: { coding_agent: 'codex', model: 'fixture-model' },
        status: 'completed',
        message: null,
        usage: {},
        facts: [],
        evidence: [],
        output: {
          findings: [
            {
              id: 'finding-1',
              title: 'Agents guess the `--name` flag',
              observation: 'Both agents invented a flag instead of reading the help.',
              significance: 'The command fails.',
              support: 'interaction',
              attribution: 'interface',
              trial_ids: ['trial-1'],
              evidence_ids: ['evidence-1'],
              fact_ids: [],
              limitations: [],
            },
          ],
          recommendations: [
            {
              id: 'recommendation-1',
              title: 'Name `--name` in the error',
              finding_ids: ['finding-1'],
              kind: 'product_experiment',
              proposed_change: 'Say which flag is missing.',
              rationale: 'Agents read errors.',
              validation: 'Run again.',
            },
          ],
        },
      }),
    ),
  );
  const file = { path: 'analysis.json', bytes: analysis.length, sha256: sha256(analysis) };
  const staging = `${prefix}/staging/${file.sha256}`;
  await store.writeStaging(
    { bucket, key: staging, bytes: file.bytes, sha256: file.sha256 },
    Readable.from([analysis]),
  );
  await store.seal(
    { bucket, key: `${prefix}/objects/${file.sha256}`, bytes: file.bytes, sha256: file.sha256 },
    staging,
  );
  const manifest = analysisCheckpointSchema.parse({
    protocol: 'evaluation_analysis_v1',
    org_id: run.orgId,
    evaluation_id: run.evaluationId,
    execution_id: run.executionId,
    analysis_id: id,
    source_request_id: identity.request_id,
    source_sha256: identity.sha256,
    ...hashes,
    status: 'completed',
    files: [file],
  });
  const body = canonicalJson(toJsonValue(manifest));
  const output = {
    key: `${prefix}/manifests/${body.hash}`,
    sha256: body.hash,
    bytes: body.bytes.length,
  };
  await store.putJson(
    { bucket, key: output.key },
    parseJson(Buffer.from(body.bytes).toString('utf8')),
    { maxBytes: 1024 * 1024 },
  );
  await admin.execute(sql`INSERT INTO malm.analyses(id,org_id,execution_id,request_id,request_sha256,
      source,reviewer_index,reviewer_agent,status,input_sha256,settings_sha256,output,released_at)
    VALUES (${id}::uuid,${run.orgId}::uuid,${run.executionId}::uuid,${run.requestId}::uuid,${'a'.repeat(64)},
      ${JSON.stringify(source)}::jsonb,0,${JSON.stringify(config.agents.trials[0])}::jsonb,'completed',
      ${hashes.input_sha256},${hashes.settings_sha256},${JSON.stringify(output)}::jsonb,now())`);
};
