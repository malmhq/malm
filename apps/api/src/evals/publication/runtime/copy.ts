import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { sql } from 'drizzle-orm';
import type { z } from 'zod';
import { InvariantError, ObjectStoreError, objectChunkSchema, parseJson } from '@malm/contracts';
import { evaluationResultsArtifactSchema } from '@malm/eval-contracts';
import type { createObjectStore } from '@malm/object-storage';
import type { Database } from '../../../database/connection.ts';
import { inOrganization, inOrganizationWrite } from '../../../database/client.ts';
import {
  readControllerExecutionCheckpoint,
  readControllerExecutionResultRow,
} from '../../results/controller-execution.ts';
import { pendingRowSchema } from './runtime.schema.ts';
import { publisherLogger } from '../../../observability/logger.ts';

type PendingRow = z.infer<typeof pendingRowSchema>;

type Copier = {
  apiPool: Database;
  store: ReturnType<typeof createObjectStore>;
  privateBucket: string;
  publicationBucket: string;
};

// Only the actor field is required by the tenant helper; this process acts as no user.
const principal = (orgId: string) => ({
  actor: { kind: 'api-key' as const, id: 'report-publisher' },
  org_id: orgId,
});

/** Pending public copies across tenants, read through the operator select policy. */
const readPendingRows = async (operator: Database) =>
  pendingRowSchema.array().parse(
    (
      await operator.execute(sql`
        SELECT p.org_id,x.evaluation_id,p.execution_id,p.request_id
        FROM malm.publications p
        JOIN malm.organizations o ON o.id=p.org_id
        JOIN malm.executions x ON x.org_id=p.org_id AND x.id=p.execution_id
        WHERE p.visibility='public' AND p.copy_state='pending' AND o.status='active'
        ORDER BY p.requested_at LIMIT 20
      `)
    ).rows,
  );

/** Check details quote raw evidence, so the public results never carry them. */
const withoutCheckDetails = async (source: Readable) => {
  const chunks: Buffer[] = [];
  for await (const chunk of source) {
    chunks.push(Buffer.from(objectChunkSchema.parse(chunk)));
  }
  const results = evaluationResultsArtifactSchema.parse(
    parseJson(Buffer.concat(chunks).toString('utf8')),
  );
  for (const finding of results.execution.trials.flatMap((trial) => trial.findings)) {
    delete finding.details;
  }
  const body = Buffer.from(JSON.stringify(results));
  return {
    body: Readable.from([body]),
    bytes: body.length,
    sha256: createHash('sha256').update(body).digest('hex'),
  };
};

/** Copy the run's stored results.json and traces/*.json; returns the run revision copied. */
const copyExecution = async (copier: Copier, row: PendingRow) => {
  const { store, apiPool, privateBucket } = copier;
  const signal = AbortSignal.timeout(300_000);
  const stored = await inOrganization(apiPool, principal(row.org_id), async (client) => {
    const ids = { org: row.org_id, evaluation: row.evaluation_id, execution: row.execution_id };
    const found = await readControllerExecutionResultRow(client, ids);
    return found
      ? {
          found,
          manifest: await readControllerExecutionCheckpoint(
            { store, bucket: privateBucket },
            found,
            signal,
          ),
        }
      : null;
  });
  if (!stored) {
    throw new ObjectStoreError('object_not_found');
  }
  // A rerun can finish after the switch was accepted; copy only a checked run that has results.
  if (
    !stored.manifest.redaction_checked ||
    !stored.manifest.files.some((file) => file.path === 'results.json')
  ) {
    throw new InvariantError('The run has no redaction check or no results to copy.');
  }
  const prefix = `orgs/${row.org_id}/executions/${row.execution_id}`;
  // The first file is the report itself; only results and traces are public.
  for (const file of stored.manifest.files.slice(1)) {
    const source = await store.readVerified(
      {
        bucket: privateBucket,
        key: `${stored.found.prefix}/objects/${file.sha256}`,
        bytes: file.bytes,
        sha256: file.sha256,
      },
      signal,
    );
    const { body, bytes, sha256 } =
      file.path === 'results.json'
        ? await withoutCheckDetails(source)
        : { body: source, bytes: file.bytes, sha256: file.sha256 };
    // A rerun or a republish after a regrade replaces the previous copy.
    await store.replace(
      { bucket: copier.publicationBucket, key: `${prefix}/${file.path}`, bytes, sha256 },
      body,
    );
  }
  return { prefix: `${prefix}/`, revision: stored.found.ref.sha256 };
};

/** Settle the row only while its request is still the current one (last request wins). */
const settle = (
  { apiPool }: Copier,
  row: PendingRow,
  result: { state: 'copied'; prefix: string; revision: string } | { state: 'failed' },
) =>
  inOrganizationWrite(apiPool, principal(row.org_id), (client) =>
    client.execute(
      result.state === 'copied'
        ? sql`UPDATE malm.publications SET copy_state='copied',copy_prefix=${result.prefix},
            copy_revision=${result.revision},copy_finished_at=now()
            WHERE org_id=${row.org_id}::uuid AND execution_id=${row.execution_id}::uuid
              AND request_id=${row.request_id}::uuid AND copy_state='pending'`
        : sql`UPDATE malm.publications SET copy_state='failed',copy_finished_at=now()
            WHERE org_id=${row.org_id}::uuid AND execution_id=${row.execution_id}::uuid
              AND request_id=${row.request_id}::uuid AND copy_state='pending'`,
    ),
  );

/** Finish every pending copy once. A crash leaves rows pending, so the next pass redoes them. */
export const finishCopies = async (copier: Copier, rows: PendingRow[]) => {
  let copied = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      const done = await copyExecution(copier, row);
      await settle(copier, row, { state: 'copied', ...done });
      copied++;
    } catch (error) {
      publisherLogger.error({
        event: 'publication_copy_failed',
        organization_id: row.org_id,
        execution_id: row.execution_id,
        request_id: row.request_id,
        code: error instanceof ObjectStoreError ? error.code : 'PUBLICATION_COPY_FAILED',
      });
      await settle(copier, row, { state: 'failed' });
      failed++;
    }
  }
  return { copied, failed };
};

export const createPublicationCopier = (copier: Copier & { operator: Database }) => async () =>
  finishCopies(copier, await readPendingRows(copier.operator));
