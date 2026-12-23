import type { z } from 'zod';
import { ApiError, canonicalJson, sameJson, toJsonValue } from '@malm/contracts';
import type { ObjectStore } from '@malm/object-storage';
import {
  analysisInputLimits,
  analysisSourceIdentity,
  controllerActionClaimSchema,
  controllerResultPageSchema,
  sandboxProviderKeyRejectedCause,
} from '@malm/eval-contracts';
import type {
  analysisInventorySchema,
  controllerSavedTrialCheckpointSchema,
  controllerTrialCheckpointSchema,
} from '@malm/eval-contracts';
import { ControllerOperationError } from '../executions/controller/diagnostics.ts';
import { controllerReportKey } from '../executions/controller/actions/report.ts';
import { trialCapturePrefix } from '../executions/controller/capture/verify.ts';
import { capturePrefix } from '../execution-workers/evidence/allocation.ts';
import { readControllerSavedMetadata } from '../results/controller-saved.ts';
import type { AnalysisStoredSource } from './analysis.schema.ts';
import { invalid, noCaptured, tooLarge, verifyTrial } from './trial-verification.ts';
import type { Entry, File, Metadata, Reference, Scope } from './trial-verification.ts';

type Source = AnalysisStoredSource;

export type AnalysisSelectedTrial = {
  entry: Entry;
  source: z.infer<typeof controllerTrialCheckpointSchema>;
  baseline: z.infer<typeof controllerSavedTrialCheckpointSchema> | null;
  files: File[];
  prefix: string;
};

export const analysisRuntimeUnavailableMessage =
  'Analysis could not start: the sealed runtime this analysis was pinned to is missing or failed verification on the controller. No model was launched. Start a new analysis after the server is updated.';

const knownPreparationFailureCodes = new Set([
  'ANALYSIS_SOURCE_STALE',
  'ANALYSIS_SELECTION_INVALID',
  'ANALYSIS_SELECTION_TOO_LARGE',
]);

/**
 * Known admission/staging failures keep their stable code and actionable message on the analysis
 * row. Unknown errors use the generic preparation message so internal details stay private.
 */
/** Controller failures whose message is fixed text the user can act on. */
const explainedControllerHints: Readonly<Record<string, string>> = {
  TRIAL_PLAN_SECRET_MISSING: '',
  SANDBOX_PROVIDER_SECRET_LIMIT: '',
  SANDBOX_PROVIDER_KEY_REJECTED: sandboxProviderKeyRejectedCause.next,
};

const unexplainedFailureMessage = (analystLaunched: boolean) =>
  analystLaunched
    ? 'Analysis failed while saving its result, after the analyst was launched. Inspect the retained controller diagnostics.'
    : 'Analysis preparation failed; no model was launched. Inspect the retained controller diagnostics.';

export const analysisFailureMessage = (error: unknown, analystLaunched = false) =>
  error instanceof ApiError && knownPreparationFailureCodes.has(error.code)
    ? `${error.code}: ${error.message}`
    : error instanceof ControllerOperationError &&
        Object.hasOwn(explainedControllerHints, error.code)
      ? `${error.code}: ${error.message} ${error.hint ?? explainedControllerHints[error.code] ?? ''}`.trim()
      : unexplainedFailureMessage(analystLaunched);

export const analysisInventoryDigest = (
  trials: readonly AnalysisSelectedTrial[],
  unavailable: readonly Entry[],
) =>
  canonicalJson(
    toJsonValue({
      trials: trials.map((trial) => ({
        trial_id: trial.entry.trial_id,
        attempt: trial.entry.attempt,
        checkpoint_sha256: trial.entry.checkpoint?.sha256 ?? null,
        grading_checkpoint_sha256: trial.entry.grading_revision?.checkpoint.sha256 ?? null,
        files: trial.files.map((file) => ({
          path: file.path,
          bytes: file.bytes,
          sha256: file.sha256,
        })),
      })),
      unavailable: unavailable.map((entry) => ({
        trial_id: entry.trial_id,
        attempt: entry.attempt,
        ordinal: entry.ordinal,
      })),
    }),
  ).hash;

export type AnalysisSelection = {
  inventory: z.infer<typeof analysisInventorySchema>;
  trials: AnalysisSelectedTrial[];
  unavailable: Entry[];
};

type Grant = (bytes: number, operations: number) => Promise<void>;

const readMetadata =
  (options: { store: ObjectStore; bucket: string; signal: AbortSignal; grant: Grant }): Metadata =>
  async (ref, schema) => {
    const { store, bucket, signal, grant } = options;
    await grant(ref.bytes, 1);
    return readControllerSavedMetadata({ store, bucket, ref, schema, signal });
  };

const capturePrefixFor = (scope: Scope) =>
  capturePrefix({
    org_id: scope.org_id,
    evaluation_id: scope.evaluation_id,
    id: scope.execution_id,
  });

const selectedTrial = (
  entry: Entry,
  verified: Awaited<ReturnType<typeof verifyTrial>>,
  scope: Scope,
): AnalysisSelectedTrial => ({
  entry,
  source: verified.checkpoint,
  baseline: verified.baseline,
  files: verified.files,
  prefix: verified.baseline ? capturePrefixFor(scope) : trialCapturePrefix(verified.checkpoint),
});

/** The accepted attempts and their running file and byte totals. */
type Tally = { trials: AnalysisSelectedTrial[]; files: number; bytes: number };

const addVerified = (
  tally: Tally,
  accepted: { entry: Entry; verified: Awaited<ReturnType<typeof verifyTrial>>; scope: Scope },
) => {
  const { entry, verified, scope } = accepted;
  tally.bytes += verified.files.reduce((total, file) => total + file.bytes, 0);
  if (tally.bytes > analysisInputLimits.bytes) {
    throw tooLarge();
  }
  tally.files += verified.files.length;
  tally.trials.push(selectedTrial(entry, verified, scope));
};

const assertReadySelection = (source: Extract<Source, { kind: 'ready' }>) => {
  const { selection } = source;
  if (
    selection.selected < 1 ||
    selection.selected !== selection.trials.length ||
    selection.selected !== source.entries.length
  ) {
    throw invalid();
  }
  if (source.entries.length > analysisInputLimits.attempts) {
    throw tooLarge();
  }
};

/** Read and verify a frozen ready source: one entry per selected trial, no result pages. */
const selectReadyInventory = async (
  source: Extract<Source, { kind: 'ready' }>,
  metadata: Metadata,
): Promise<AnalysisSelection> => {
  assertReadySelection(source);
  const configSha256 = canonicalJson(toJsonValue(source.config)).hash;
  let expected: { input_sha256: string; preparation_sha256: string | null } | null = null;
  const tally: Tally = { trials: [], files: 0, bytes: 0 };
  for (const entry of source.entries) {
    if (!entry.checkpoint) {
      throw invalid();
    }
    const scope = source.scope;
    const verified = await verifyTrial(metadata, {
      entry,
      ref: entry.checkpoint,
      scope,
      configSha256,
      expected,
    });
    expected ??= {
      input_sha256: verified.checkpoint.input_sha256,
      preparation_sha256: verified.checkpoint.preparation_sha256,
    };
    addVerified(tally, { entry, verified, scope });
  }
  if (!tally.trials.length) {
    throw noCaptured();
  }
  return {
    inventory: {
      source_sha256: source.selection.sha256,
      captured_attempts: tally.trials.length,
      unavailable_attempts: 0,
      files: tally.files,
      bytes: tally.bytes,
      sha256: analysisInventoryDigest(tally.trials, []),
      unavailable: [],
    },
    trials: tally.trials,
    unavailable: [],
  };
};

type FinalizedSource = Exclude<Source, { kind: 'ready' }>;

/** The mutable state of one walk over a finalized source's result pages. */
type PageWalk = {
  parent: FinalizedSource['manifest'];
  scope: z.infer<typeof controllerActionClaimSchema>;
  metadata: Metadata;
  tally: Tally;
  unavailable: Entry[];
  seenPages: Set<string>;
  seenTrials: Set<string>;
  ordinal: number;
};

const readResultPage = async (walk: PageWalk, ref: Reference) => {
  if (
    walk.seenPages.has(ref.sha256) ||
    ref.key !== controllerReportKey(walk.scope, ref.sha256, 'page') ||
    walk.seenPages.size >= analysisInputLimits.attempts
  ) {
    throw invalid();
  }
  walk.seenPages.add(ref.sha256);
  const page = await walk.metadata(ref, controllerResultPageSchema);
  if (
    !sameJson(controllerActionClaimSchema.strip().parse(page), walk.scope) ||
    page.selection_sha256 !== walk.parent.selection_sha256
  ) {
    throw invalid();
  }
  return page;
};

const acceptPageEntry = async (walk: PageWalk, entry: Entry) => {
  if (
    entry.ordinal <= walk.ordinal ||
    walk.seenTrials.has(entry.trial_id) ||
    walk.seenTrials.size >= analysisInputLimits.attempts
  ) {
    throw invalid();
  }
  walk.ordinal = entry.ordinal;
  walk.seenTrials.add(entry.trial_id);
  if (!entry.checkpoint) {
    walk.unavailable.push(entry);
    return;
  }
  const { parent, scope } = walk;
  const verified = await verifyTrial(walk.metadata, {
    entry,
    ref: entry.checkpoint,
    scope,
    configSha256: parent.config_sha256,
    expected: { input_sha256: parent.input_sha256, preparation_sha256: parent.preparation_sha256 },
  });
  addVerified(walk.tally, { entry, verified, scope });
};

const selectFinalizedInventory = async (
  source: FinalizedSource,
  metadata: Metadata,
): Promise<AnalysisSelection> => {
  const parent = source.manifest;
  if (parent.result_entries > analysisInputLimits.attempts) {
    throw tooLarge();
  }
  const walk: PageWalk = {
    parent,
    scope: controllerActionClaimSchema.strip().parse(parent),
    metadata,
    tally: { trials: [], files: 0, bytes: 0 },
    unavailable: [],
    seenPages: new Set(),
    seenTrials: new Set(),
    ordinal: -1,
  };
  let ref = parent.result_pages;
  while (ref) {
    const page = await readResultPage(walk, ref);
    for (const entry of page.entries) {
      await acceptPageEntry(walk, entry);
    }
    ref = page.next;
  }
  const { tally, unavailable } = walk;
  if (tally.trials.length + unavailable.length !== parent.result_entries) {
    throw invalid();
  }
  if (!tally.trials.length) {
    throw noCaptured();
  }
  return {
    inventory: {
      source_sha256: analysisSourceIdentity(source).sha256,
      captured_attempts: tally.trials.length,
      unavailable_attempts: unavailable.length,
      files: tally.files,
      bytes: tally.bytes,
      sha256: analysisInventoryDigest(tally.trials, unavailable),
      unavailable: unavailable.map((entry) => ({
        trial_id: entry.trial_id,
        attempt: entry.attempt,
        ordinal: entry.ordinal,
        status: entry.status,
      })),
    },
    trials: tally.trials,
    unavailable,
  };
};

/**
 * Read and verify the current analysis source exactly once for preview and staging.
 * This performs metadata reads only. It never uploads, allocates a job or changes SQL state.
 */
export const selectAnalysisInventory = (
  source: Source,
  access: { store: ObjectStore; bucket: string; signal: AbortSignal; grant?: Grant },
): Promise<AnalysisSelection> => {
  const metadata = readMetadata({
    store: access.store,
    bucket: access.bucket,
    signal: access.signal,
    grant: access.grant ?? (() => Promise.resolve()),
  });
  return 'kind' in source
    ? selectReadyInventory(source, metadata)
    : selectFinalizedInventory(source, metadata);
};
