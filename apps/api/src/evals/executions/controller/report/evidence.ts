import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { InvariantError, canonicalJson, toJsonValue } from '@malm/contracts';
import type { ObjectStore } from '@malm/object-storage';
import type { Database } from '../../../../database/connection.ts';
import {
  controllerActionClaimSchema,
  type controllerExecutionSummarySchema,
  controllerResultPageSchema,
  controllerSavedTrialCheckpointSchema,
  controllerTrialCheckpointSchema,
} from '@malm/eval-contracts';
import { capturePrefix } from '../../../execution-workers/evidence/allocation.ts';
import { controllerReportKey } from '../actions/report.ts';
import {
  grantControllerReportEvidenceTransfer,
  readControllerReportInputs,
} from '../actions/report-commit.ts';
import { readControllerSavedMetadata } from '../../../results/controller-saved.ts';
import type { z } from 'zod';
import { stageCapturedFiles } from '../capture/transfers.ts';
import { controllerLogger } from '../../../../observability/logger.ts';

export const controllerReportTransfer = (
  pool: Database,
  scope: z.infer<typeof controllerActionClaimSchema>,
) => ({
  prefix: capturePrefix({
    org_id: scope.org_id,
    evaluation_id: scope.evaluation_id,
    id: scope.execution_id,
  }),
  staging: 'report/' + scope.request_id,
  grant: (bytes: number, operations: number) =>
    grantControllerReportEvidenceTransfer(pool, scope, { bytes, operations }),
});

type ReportEvidenceInput = {
  pool: Database;
  store: ObjectStore;
  bucket: string;
  summary: z.infer<typeof controllerExecutionSummarySchema>;
  directory: string;
  diskBytes: number;
  signal: AbortSignal;
};

type ReportEvidenceRead = ReportEvidenceInput & {
  scope: z.infer<typeof controllerActionClaimSchema>;
  transfer: ReturnType<typeof controllerReportTransfer>;
};

type ReportEntry = z.infer<typeof controllerResultPageSchema>['entries'][number];

type ReportCheckpoint =
  | z.infer<typeof controllerTrialCheckpointSchema>
  | z.infer<typeof controllerSavedTrialCheckpointSchema>;

/** Why the run's summary alone rules out stored results. */
const summaryRefusal = (summary: ReportEvidenceInput['summary']) => {
  if (summary.status === 'unknown') {
    return 'execution_status_unknown';
  }
  return !summary.result_entries || summary.result_entries !== summary.progress.total
    ? 'trials_missing_from_results'
    : null;
};

const readReportPage = async (
  read: ReportEvidenceRead,
  ref: NonNullable<ReportEvidenceInput['summary']['result_pages']>,
) => {
  if (ref.key !== controllerReportKey(read.scope, ref.sha256, 'page')) {
    throw new InvariantError('Report page escaped its frozen execution.');
  }
  await read.transfer.grant(ref.bytes, 1);
  const page = await readControllerSavedMetadata({
    store: read.store,
    bucket: read.bucket,
    ref,
    schema: controllerResultPageSchema,
    signal: read.signal,
  });
  if (
    canonicalJson(toJsonValue(controllerActionClaimSchema.strip().parse(page))).hash !==
      canonicalJson(toJsonValue(read.scope)).hash ||
    page.selection_sha256 !== read.summary.selection_sha256
  ) {
    throw new InvariantError('Report page differs from its frozen selection.');
  }
  return page;
};

const sameTrial = (native: z.infer<typeof controllerTrialCheckpointSchema>, entry: ReportEntry) =>
  native.trial_id === entry.trial_id && native.attempt === entry.attempt;

const sameExecution = (
  native: z.infer<typeof controllerTrialCheckpointSchema>,
  scope: ReportEvidenceRead['scope'],
) =>
  native.org_id === scope.org_id &&
  native.evaluation_id === scope.evaluation_id &&
  native.execution_id === scope.execution_id;

const checkpointDiffers = (
  read: ReportEvidenceRead,
  entry: ReportEntry,
  checkpoint: ReportCheckpoint,
) => {
  const native = 'source' in checkpoint ? checkpoint.source : checkpoint;
  return (
    !sameTrial(native, entry) ||
    !sameExecution(native, read.scope) ||
    native.config_sha256 !== read.summary.config_sha256 ||
    ('source' in checkpoint && checkpoint.source_checkpoint.sha256 !== entry.checkpoint?.sha256)
  );
};

/** The trial's graded checkpoint when it was graded again, else its own. */
const latestCheckpoint = (entry: ReportEntry) =>
  entry.checkpoint && (entry.grading_revision?.checkpoint ?? entry.checkpoint);

const readReportCheckpoint = async (
  read: ReportEvidenceRead,
  entry: ReportEntry,
  reference: NonNullable<ReportEntry['checkpoint']>,
) => {
  if (!reference.key.startsWith(read.transfer.prefix + '/')) {
    throw new InvariantError('Trial checkpoint escaped its frozen execution.');
  }
  const checkpoint: ReportCheckpoint = entry.grading_revision
    ? await readControllerSavedMetadata({
        store: read.store,
        bucket: read.bucket,
        ref: reference,
        schema: controllerSavedTrialCheckpointSchema,
        signal: read.signal,
      })
    : await readControllerSavedMetadata({
        store: read.store,
        bucket: read.bucket,
        ref: reference,
        schema: controllerTrialCheckpointSchema,
        signal: read.signal,
      });
  if (checkpointDiffers(read, entry, checkpoint)) {
    throw new InvariantError('Report checkpoint differs from the indexed trial.');
  }
  return {
    checkpoint,
    bytes: reference.bytes + checkpoint.files.reduce((total, file) => total + file.bytes, 0),
  };
};

/** One selected trial, in ordinal order, with its checkpoint if one was retained. */
type Selected = { entry: ReportEntry; checkpoint: ReportCheckpoint | null };

/**
 * A trial without a checkpoint (never started, or its evidence was lost) has nothing to read.
 * Null for a checkpoint that did not pass redaction: nothing of that run is staged.
 */
const loadSelected = async (read: ReportEvidenceRead, entry: ReportEntry) => {
  const reference = latestCheckpoint(entry);
  if (!reference) {
    return { checkpoint: null, bytes: 0 };
  }
  const loaded = await readReportCheckpoint(read, entry, reference);
  const { checkpoint } = loaded;
  const native = 'source' in checkpoint ? checkpoint.source : checkpoint;
  if (native.redaction_checked) {
    return loaded;
  }
  if (read.summary.redaction_checked) {
    throw new InvariantError('Report checkpoint differs from the indexed trial.');
  }
  return null;
};

/** Reads every selected checkpoint in ordinal order; a string says why none may be staged. */
const selectReportCheckpoints = async (read: ReportEvidenceRead) => {
  const selected: Selected[] = [];
  let ref = read.summary.result_pages;
  let bytes = 0;
  while (ref) {
    const page = await readReportPage(read, ref);
    const references = page.entries.flatMap((entry) => latestCheckpoint(entry) ?? []);
    await read.transfer.grant(
      references.reduce((total, reference) => total + reference.bytes, 0),
      references.length,
    );
    for (const entry of page.entries) {
      const loaded = await loadSelected(read, entry);
      if (!loaded) {
        return 'redaction_not_checked';
      }
      bytes += loaded.bytes;
      if (entry.ordinal !== selected.length || selected.length >= read.summary.result_entries) {
        throw new InvariantError('Report evidence differs from its selected ordinals.');
      }
      if (bytes > read.diskBytes) {
        return 'evidence_over_disk_allowance';
      }
      selected.push({ entry, checkpoint: loaded.checkpoint });
    }
    ref = page.next;
  }
  if (selected.length !== read.summary.result_entries) {
    throw new InvariantError('Report evidence is missing selected trials.');
  }
  return selected;
};

type ReportInputs = Awaited<ReturnType<typeof readControllerReportInputs>>;

/** The frozen identity of a trial without a checkpoint, for the renderer to list without evidence. */
const writeNoEvidence = async (
  target: string,
  entry: ReportEntry,
  { execution_id, config }: { execution_id: string; config: ReportInputs['config'] },
) => {
  const { trial_id, attempt, scenario_id, coding_agent_index, repetition } = entry;
  const status = entry.task_may_have_started ? entry.status : 'not_started';
  await mkdir(target, { mode: 0o700 });
  await writeFile(
    join(target, 'no-evidence.json'),
    JSON.stringify({
      trial: {
        trial_id,
        execution_id,
        attempt,
        scenario_id,
        coding_agent_index,
        repetition,
        status,
      },
      scenario: config.scenarios.find(({ id }) => id === scenario_id),
      agent: config.agents.trials[coding_agent_index],
    }),
    { flag: 'wx', mode: 0o444 },
  );
};

const writeReportEvidence = async (read: ReportEvidenceRead, selected: Selected[]) => {
  const { config, failedReviews } = await readControllerReportInputs(read.pool, read.scope);
  // Charged once: a grant for each group of files would wait on the database longer than the copies.
  const files = selected.flatMap(({ checkpoint }) => checkpoint?.files ?? []);
  await read.transfer.grant(
    files.reduce((bytes, file) => bytes + file.bytes, 0),
    files.length,
  );
  const transfer = { ...read.transfer, grant: () => Promise.resolve() };
  for (const [ordinal, { entry, checkpoint }] of selected.entries()) {
    const target = join(read.directory, String(ordinal));
    if (!checkpoint) {
      await writeNoEvidence(target, entry, { execution_id: read.scope.execution_id, config });
      continue;
    }
    await stageCapturedFiles({
      store: read.store,
      bucket: read.bucket,
      transfer,
      directory: target,
      files: checkpoint.files,
      signal: read.signal,
    });
    await writeFile(join(target, 'checkpoint.json'), JSON.stringify(checkpoint), {
      flag: 'wx',
      mode: 0o444,
    });
    const trialId = 'source' in checkpoint ? checkpoint.attempt.trial_id : checkpoint.trial_id;
    if (failedReviews.has(trialId)) {
      await writeFile(join(target, 'judge-failed'), '', { flag: 'wx', mode: 0o444 });
    }
  }
};

export const reportResultsSkipped = (execution_id: string, reason: string) => {
  controllerLogger.warn({ event: 'controller_report_results_skipped', reason, execution_id });
  return false;
};

export const stageControllerReportEvidence = async (input: ReportEvidenceInput) => {
  const { execution_id } = input.summary;
  const refusal = summaryRefusal(input.summary);
  if (refusal) {
    return reportResultsSkipped(execution_id, refusal);
  }
  const scope = controllerActionClaimSchema.strip().parse(input.summary);
  const read = { ...input, scope, transfer: controllerReportTransfer(input.pool, scope) };
  const selected = await selectReportCheckpoints(read);
  if (typeof selected === 'string') {
    return reportResultsSkipped(execution_id, selected);
  }
  if (selected.every(({ checkpoint }) => !checkpoint)) {
    return reportResultsSkipped(execution_id, 'no_trial_evidence');
  }
  await writeReportEvidence(read, selected);
  return true;
};
