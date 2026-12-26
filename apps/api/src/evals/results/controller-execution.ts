import { sealedConfigHash } from './sealed-config.ts';
import { sql } from 'drizzle-orm';
import type { Transaction } from '../../database/connection.ts';
import {
  ApiError,
  canonicalJson,
  objectChunkSchema,
  parseJson,
  sameJson,
  toJsonValue,
} from '@malm/contracts';
import type { ObjectStore } from '@malm/object-storage';
import {
  controllerActionClaimSchema,
  controllerExecutionCheckpointSchema,
  controllerResultPageSchema,
  checkpointReferenceSchema,
  savedCheckpointLimits,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import {
  controllerExecutionResultRowSchema,
  controllerExecutionSnapshotSchema,
} from './controller-execution.schema.ts';
import { controllerReportKey } from '../executions/controller/actions/report.ts';
import { capturePrefix } from '../execution-workers/evidence/allocation.ts';
import { trialCheckpointUnavailable } from '../trial-checkpoint-errors.ts';

const unavailable = () =>
  trialCheckpointUnavailable(
    'Parent results are not completely acknowledged yet. Retain the selected trial evidence.',
  );

type ExecutionRow = z.infer<typeof controllerExecutionResultRowSchema>;
type Snapshot = z.infer<typeof controllerExecutionSnapshotSchema>;
type ExecutionIds = { org: string; evaluation: string; execution: string };

const parseResultRow = (rows: unknown[]) => {
  if (!rows.length) {
    throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Execution not found.' });
  }
  const parsed = controllerExecutionResultRowSchema.safeParse(rows[0]);
  if (!parsed.success) {
    throw unavailable();
  }
  return parsed.data;
};

const pinnedSnapshot = (row: ExecutionRow, baseline: string | undefined) => {
  const snapshot = controllerExecutionSnapshotSchema.parse(row);
  if (snapshot.result_head && snapshot.result_head.request_id !== row.work_request.request_id) {
    throw unavailable();
  }
  if (baseline && snapshot.result_head?.manifest_sha256 !== baseline) {
    throw new ApiError({
      status: 404,
      code: 'NOT_FOUND',
      message: 'Saved parent evidence not found.',
    });
  }
  return snapshot;
};

/** The controller result head, or null while the execution has no controller results yet. */
const controllerResultHead = (row: ExecutionRow, snapshot: Snapshot) => {
  const head = snapshot.result_head;
  if (head?.protocol !== 'controller_execution_results_v1') {
    if (row.controller_action) {
      throw unavailable();
    }
    return null;
  }
  return head;
};

type ResultHead = NonNullable<ReturnType<typeof controllerResultHead>>;

const finalCheckpoint = (action: Snapshot['controller_action']) =>
  action?.phase === 'report' && action.state === 'finished'
    ? action.report?.final_checkpoint
    : undefined;

const headMismatch = (ids: ExecutionIds, found: { snapshot: Snapshot; head: ResultHead }) =>
  found.head.org_id !== ids.org ||
  found.head.evaluation_id !== ids.evaluation ||
  found.head.execution_id !== ids.execution ||
  found.head.request_id !== found.snapshot.work_request.request_id ||
  found.head.action_revision !== found.snapshot.work_request.action_revision;

const reportLinkMismatch = (found: {
  head: ResultHead;
  scope: z.infer<typeof controllerActionClaimSchema>;
  ref: z.infer<typeof checkpointReferenceSchema>;
  checkpoint: z.infer<typeof checkpointReferenceSchema>;
}) =>
  !sameJson(controllerActionClaimSchema.strip().parse(found.head), found.scope) ||
  found.head.manifest_sha256 !== found.ref.sha256 ||
  !sameJson(found.head.checkpoint, found.ref) ||
  !sameJson(found.checkpoint, found.ref) ||
  found.ref.key !== controllerReportKey(found.scope, found.ref.sha256, 'manifest');

/** The acknowledged final report action this head points at, or unavailable. */
const acknowledgedReport = (
  ids: ExecutionIds,
  found: { row: ExecutionRow; snapshot: Snapshot; head: ResultHead },
) => {
  const { row, snapshot, head } = found;
  const action = snapshot.controller_action;
  const ref = finalCheckpoint(action);
  if (
    !action ||
    !ref ||
    !snapshot.checkpoint ||
    !row.selection_manifest ||
    headMismatch(ids, { snapshot, head }) ||
    reportLinkMismatch({ head, scope: action.scope, ref, checkpoint: snapshot.checkpoint })
  ) {
    throw unavailable();
  }
  return { action, ref, selection: row.selection_manifest };
};

/** Resolve the protected completed report under tenant RLS, before any object I/O. */
export const readControllerExecutionResultRow = async (
  client: Transaction,
  ids: ExecutionIds,
  baseline?: string,
) => {
  const result = await client.execute(
    sql`SELECT e.config AS config_snapshot,e.sealed_config_sha256,e.inputs AS input_manifest,e.selection->'manifest' AS selection_manifest,
      s.preparation,s.action AS controller_action,
      s.result_head,s.checkpoint,r.request AS work_request
      FROM malm.executions e
      JOIN malm.execution_requests r ON r.org_id=e.org_id AND r.id=e.current_request_id
      LEFT JOIN malm.execution_states s ON s.org_id=e.org_id AND s.execution_id=e.id
      WHERE e.org_id=${ids.org} AND e.evaluation_id=${ids.evaluation} AND e.id=${ids.execution}`,
  );
  const row = parseResultRow(result.rows);
  const snapshot = pinnedSnapshot(row, baseline);
  const head = controllerResultHead(row, snapshot);
  if (!head) {
    return null;
  }
  const { action, ref, selection } = acknowledgedReport(ids, { row, snapshot, head });
  if (baseline && baseline !== ref.sha256) {
    throw new ApiError({
      status: 404,
      code: 'NOT_FOUND',
      message: 'Saved parent evidence not found.',
    });
  }
  return {
    scope: action.scope,
    ref,
    head,
    prefix: capturePrefix({
      org_id: ids.org,
      evaluation_id: ids.evaluation,
      id: ids.execution,
    }),
    scenarios: row.config_snapshot.scenarios,
    config_sha256: sealedConfigHash({ config: row.config_snapshot, ...row }),
    input_sha256: row.input_manifest.sha256,
    preparation_sha256: row.preparation ? canonicalJson(toJsonValue(row.preparation)).hash : null,
    selection_sha256: selection.sha256,
    predates_agent_shape: Boolean(row.sealed_config_sha256),
  };
};

type ResultStore = { store: ObjectStore; bucket: string };

const readMetadata = async <S extends z.ZodType<object>>(
  read: ResultStore & { signal: AbortSignal },
  ref: z.infer<typeof checkpointReferenceSchema>,
  schema: S,
): Promise<z.infer<S>> => {
  if (ref.bytes > savedCheckpointLimits.metadata) {
    throw unavailable();
  }
  const body = await read.store.readVerified({ bucket: read.bucket, ...ref }, read.signal);
  const chunks: Buffer[] = [];
  let bytes = 0;
  try {
    for await (const part of body) {
      const chunk = Buffer.from(objectChunkSchema.parse(part));
      bytes += chunk.length;
      if (bytes > savedCheckpointLimits.metadata) {
        throw unavailable();
      }
      chunks.push(chunk);
    }
    const value = schema.parse(parseJson(Buffer.concat(chunks).toString('utf8')));
    if (canonicalJson(toJsonValue(value)).hash !== ref.sha256) {
      throw unavailable();
    }
    return value;
  } finally {
    body.destroy();
  }
};

type ParentResultRow = NonNullable<Awaited<ReturnType<typeof readControllerExecutionResultRow>>>;

export const readControllerExecutionCheckpoint = async (
  access: ResultStore,
  row: ParentResultRow,
  signal: AbortSignal,
) => {
  const manifest = await readMetadata(
    { ...access, signal },
    row.ref,
    controllerExecutionCheckpointSchema,
  );
  if (
    !sameJson(controllerActionClaimSchema.strip().parse(manifest), row.scope) ||
    manifest.config_sha256 !== row.config_sha256 ||
    manifest.input_sha256 !== row.input_sha256 ||
    manifest.preparation_sha256 !== row.preparation_sha256 ||
    manifest.selection_sha256 !== row.selection_sha256 ||
    manifest.status !== row.head.status
  ) {
    throw unavailable();
  }
  return manifest;
};

const decodeResultCursor = (cursor: string) => {
  try {
    const bytes = Buffer.from(cursor, 'base64url');
    if (bytes.toString('base64url') !== cursor) {
      throw unavailable();
    }
    return checkpointReferenceSchema.parse(parseJson(bytes.toString('utf8')));
  } catch {
    throw new ApiError({
      status: 400,
      code: 'EXECUTION_RESULT_CURSOR_INVALID',
      message: 'Use a cursor from this parent result index.',
    });
  }
};

/** Cursors address only bounded, hash-verified pages inside this acknowledged action prefix. */
export const readControllerResultPage = async (
  access: ResultStore,
  row: ParentResultRow,
  read: { cursor: string | undefined; signal: AbortSignal },
) => {
  const manifest = await readControllerExecutionCheckpoint(access, row, read.signal);
  const ref = read.cursor ? decodeResultCursor(read.cursor) : manifest.result_pages;
  if (!ref) {
    return null;
  }
  if (ref.key !== controllerReportKey(row.scope, ref.sha256, 'page')) {
    throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Result page not found.' });
  }
  const page = await readMetadata(
    { ...access, signal: read.signal },
    ref,
    controllerResultPageSchema,
  );
  if (
    !sameJson(controllerActionClaimSchema.strip().parse(page), row.scope) ||
    page.selection_sha256 !== row.selection_sha256 ||
    page.entries.some((entry) => entry.ordinal >= manifest.progress.total)
  ) {
    throw unavailable();
  }
  return page;
};
