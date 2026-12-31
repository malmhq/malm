import { chmod, chown } from 'node:fs/promises';
import type { z } from 'zod';
import {
  InvariantError,
  canonicalJson,
  parseJson,
  sameJson,
  sha256,
  toJsonValue,
} from '@malm/contracts';
import {
  controllerSavedTrialCheckpointSchema,
  controllerSavedStoredHeadSchema,
  gradeSchema,
  controllerActionClaimSchema,
  savedCheckpointLimits,
  trialForId,
} from '@malm/eval-contracts';
import { readControllerSavedWork } from '../actions/saved.ts';
import { controllerSavedKey } from '../../../results/controller-saved.ts';
import { verifyNativeFiles } from '../../../execution-workers/evidence/native/files.ts';
import { openCaptureFile } from '../capture/files.ts';
import { reclaimTreeFromRuntime } from '../runtime-directory.ts';
import { verifyControllerObservation } from '../observation-grading.ts';
import { controllerSavedStore, uploadControllerSavedFile } from './files.ts';
import { closeSavedTrial, recordSavedGrade, savedOutput, type SavedTrialSite } from './context.ts';
import { grantSavedTransfer, type SavedInputs } from './launch.ts';
import { reviewerAgent } from './reviewer-plan.ts';
import { recordReviewerLogin } from './reviewer-login.ts';

type SavedManifest = z.infer<typeof controllerSavedTrialCheckpointSchema>;

/** The grading child stopped; find its checkpoint. Null once a silent trial is closed. */
const collectOutput = async (site: SavedTrialSite) => {
  const { run, trial } = site;
  run.confirm(site.unit);
  // The grading child has stopped. Reclaim its tree before reading the 0600
  // checkpoint and staging any output files.
  await reclaimTreeFromRuntime(site.target);
  const output = await savedOutput(site.target);
  if (!output) {
    const observed = await readControllerSavedWork(
      run.pool,
      run.scope,
      run.action.automatic_trial_id,
    );
    await closeSavedTrial(run, trial.trial_id, observed.cancelled);
  }
  return output;
};

const readManifest = async (target: string, size: number): Promise<SavedManifest> => {
  if (size > savedCheckpointLimits.metadata) {
    throw new InvariantError('Saved checkpoint exceeds its bound.');
  }
  // Remove child write access before the trusted verifier reads any output.
  await chown(target, 0, 0);
  await chmod(target, 0o700);
  const file = await openCaptureFile(target, 'saved-grading.json', size);
  try {
    return controllerSavedTrialCheckpointSchema.parse(parseJson(await file.readFile('utf8')));
  } finally {
    await file.close();
  }
};

const checkManifest = (site: SavedTrialSite, inputs: SavedInputs, manifest: SavedManifest) => {
  const { run, trial } = site;
  if (
    manifest.action !== (run.reviewing ? 'judge' : 'grade') ||
    !sameJson(controllerActionClaimSchema.strip().parse(manifest), run.scope) ||
    !sameJson(manifest.source, inputs.source) ||
    !sameJson(manifest.source_checkpoint, trial.native_checkpoint) ||
    manifest.attempt.grade !== `grades/${trial.trial_id}/${trial.grade_id}.json`
  ) {
    throw new InvariantError('Saved output differs from its original accepted inputs.');
  }
};

/** Upload the files the child added; the trial already holds the rest. */
const uploadNewFiles = async (
  site: SavedTrialSite,
  inputs: SavedInputs,
  manifest: SavedManifest,
) => {
  const { run, trial } = site;
  const previousFiles = new Set(inputs.staged.map((f) => f.sha256));
  for (const item of manifest.files) {
    if (!previousFiles.has(item.sha256)) {
      await uploadControllerSavedFile(
        run,
        {
          directory: site.target,
          file: item,
          staging: run.parallel ? sha256(Buffer.from(trial.trial_id)) : undefined,
          trial: trial.trial_id,
        },
        run.signal,
      );
    }
  }
};

const verifyGrade = async (site: SavedTrialSite, inputs: SavedInputs, manifest: SavedManifest) => {
  const { run, trial, work } = site;
  const selected = trialForId(run.scope.execution_id, work.config, trial.trial_id);
  if (!selected) {
    throw new InvariantError('Saved trial is outside its frozen matrix.');
  }
  const { outcomes } = await verifyNativeFiles({
    store: controllerSavedStore(run, { files: manifest.files, trial: trial.trial_id }),
    bucket: run.config.S3_BUCKET,
    row: {
      id: run.scope.execution_id,
      org_id: run.scope.org_id,
      evaluation_id: run.scope.evaluation_id,
      config_snapshot: work.config,
      selected_trials: [{ ...selected, attempt: trial.attempt }],
    },
    manifest: { ...inputs.source, files: manifest.files, attempts: [manifest.attempt] },
    signal: run.signal,
  });
  const outcome = outcomes[0];
  if (!outcome?.grade_sha256) {
    throw new InvariantError('Saved grading lacks a verified grade.');
  }
  return { grade_sha256: outcome.grade_sha256, verdict: outcome.verdict };
};

export const erroredReviews = <Review extends { grade: string }>(grade: { reviews: Review[] }) =>
  grade.reviews.filter((review) => review.grade === 'error');

/** The errored reviews of the saved grade, read from its verified file. */
const readErroredReviews = async (site: SavedTrialSite, manifest: SavedManifest, hash: string) => {
  const entry = manifest.files.find((file) => file.path === manifest.attempt.grade);
  if (!entry || entry.sha256 !== hash) {
    throw new InvariantError('Saved grading lacks a verified grade.');
  }
  const file = await openCaptureFile(site.target, entry.path, entry.bytes);
  try {
    const body = await file.readFile();
    if (sha256(body) !== hash) {
      throw new InvariantError('Saved grade changed during publication.');
    }
    return erroredReviews(gradeSchema.parse(parseJson(body.toString('utf8'))));
  } finally {
    await file.close();
  }
};

/** Fails a review's job so it is queued again, without counting an attempt. */
export class ReviewRefusedForRoom extends Error {
  constructor() {
    super('The sandbox provider is full; the review is queued again.');
  }
}

/** How long after the first refusal a review is still queued again. */
const reviewRoomRetryMs = 3_600_000;

/** When each review was first refused. shortcut: a restarted controller gives them a new hour. */
const firstRefusals = new Map<string, number>();

/** A review the full sandbox provider refused saves nothing and waits in the queue. */
export const requireReviewRoom = (errors: readonly { explanation: string }[], gradeId: string) => {
  const refused = errors.some(({ explanation }) =>
    explanation.includes('SANDBOX_PROVIDER_QUOTA_EXCEEDED'),
  );
  const since = firstRefusals.get(gradeId) ?? Date.now();
  if (refused && Date.now() - since < reviewRoomRetryMs) {
    firstRefusals.set(gradeId, since);
    throw new ReviewRefusedForRoom();
  }
  firstRefusals.delete(gradeId);
};

const requireRoomForAutomaticReview = async (site: SavedTrialSite, manifest: SavedManifest) => {
  if (!site.run.action.automatic_trial_id) {
    return;
  }
  const grade = manifest.files.find((file) => file.path === manifest.attempt.grade);
  const errors = await readErroredReviews(site, manifest, grade?.sha256 ?? '');
  requireReviewRoom(errors, site.trial.grade_id);
};

const publishCheckpoint = async (site: SavedTrialSite, manifest: SavedManifest) => {
  const { run, trial } = site;
  const body = canonicalJson(toJsonValue(manifest));
  const ref = {
    key: controllerSavedKey(run.scope, trial, body.hash),
    sha256: body.hash,
    bytes: body.bytes.length,
  };
  await grantSavedTransfer(site, ref.bytes * 2, 2);
  const saved = await run.store.putJson(
    { bucket: run.config.S3_BUCKET, key: ref.key },
    parseJson(Buffer.from(body.bytes).toString('utf8')),
    { maxBytes: savedCheckpointLimits.metadata, signal: run.signal },
  );
  if (saved.sha256 !== ref.sha256 || saved.bytes !== ref.bytes) {
    throw new InvariantError('Saved checkpoint changed during publication.');
  }
  return ref;
};

/**
 * Verify the stopped child's checkpoint against its sealed inputs, publish its new evidence and
 * checkpoint, then record the verified grade before committing it.
 */
export const publishSavedGrade = async (site: SavedTrialSite, inputs: SavedInputs) => {
  const { run, trial } = site;
  const output = await collectOutput(site);
  if (!output) {
    return;
  }
  const manifest = await readManifest(site.target, output.size);
  checkManifest(site, inputs, manifest);
  verifyControllerObservation(await inputs.observe(), manifest.files);
  // Before the upload, so a refused review sends nothing to storage.
  await requireRoomForAutomaticReview(site, manifest);
  await uploadNewFiles(site, inputs, manifest);
  const outcome = await verifyGrade(site, inputs, manifest);
  const errors = await readErroredReviews(site, manifest, outcome.grade_sha256);
  const checkpoint = await publishCheckpoint(site, manifest);
  const reviewer = run.reviewing ? reviewerAgent(site) : null;
  if (reviewer) {
    await recordReviewerLogin(
      run.pool,
      { ...run.scope, trial_id: trial.trial_id },
      { agent: reviewer, errors },
    );
  }
  const head = controllerSavedStoredHeadSchema.parse({
    ...run.scope,
    protocol: 'controller_saved_trial_head_v1',
    grade_id: trial.grade_id,
    trial_id: trial.trial_id,
    attempt: trial.attempt,
    source_sha256: trial.native_checkpoint.sha256,
    checkpoint,
    grade_sha256: outcome.grade_sha256,
    verdict: outcome.verdict,
    ...(manifest.attempt.judge_state ? { judge_state: manifest.attempt.judge_state } : {}),
    ...(errors.length > 0 ? { review_errored: true } : {}),
  });
  await recordSavedGrade(site, head);
};
