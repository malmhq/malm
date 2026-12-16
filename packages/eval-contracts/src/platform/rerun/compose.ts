import { isDeepStrictEqual } from 'node:util';
import type { z } from 'zod';
import { InvariantError, canonicalJson, toJsonValue } from '@malm/contracts';
import type { checkpointFileSchema, workerCheckpointSchema } from '../checkpoint.schema.ts';
import { workerRerunCheckpointSchema } from './checkpoint.schema.ts';
import type { workerSavedCheckpointSchema } from './checkpoint.schema.ts';
import type { rerunWorkRequestSchema } from '../execution.schema.ts';

export const rerunTaskFilePath = (request: string, path: string) =>
  /^(?:trials\/|grades\/|judgments\/|results\/revisions\/)/u.test(path)
    ? path
    : `actions/${request}/${path}`;

type SavedBaseline = z.infer<typeof workerSavedCheckpointSchema>;
type TaskCheckpoint = z.infer<typeof workerCheckpointSchema>;
type RerunWork = z.infer<typeof rerunWorkRequestSchema>;

const rejectRerun = (): never => {
  throw new InvariantError('Rerun checkpoint differs from its baseline or allocated task scope.');
};

const sameScope = (baseline: SavedBaseline, task: TaskCheckpoint) =>
  baseline.org_id === task.org_id &&
  baseline.evaluation_id === task.evaluation_id &&
  baseline.execution_id === task.execution_id &&
  baseline.config_sha256 === task.config_sha256 &&
  baseline.input_sha256 === task.input_sha256 &&
  baseline.preparation_sha256 === task.preparation_sha256;

const sameWork = (baseline: SavedBaseline, task: TaskCheckpoint, work: RerunWork) =>
  canonicalJson(toJsonValue(baseline)).hash === work.baseline.manifest_sha256 &&
  baseline.action_revision < work.action_revision &&
  task.action_revision === work.action_revision &&
  task.request_id === work.request_id &&
  task.request_id !== baseline.request_id;

const settled = (baseline: SavedBaseline, task: TaskCheckpoint) =>
  ['completed', 'failed', 'cancelled'].includes(baseline.status) &&
  ['completed', 'failed', 'cancelled', 'unknown'].includes(task.status) &&
  !baseline.attempts.some((trial) => ['queued', 'running'].includes(trial.status)) &&
  !task.attempts.some((trial) => ['queued', 'running'].includes(trial.status));

const rerunTrialsAllocated = (baseline: SavedBaseline, task: TaskCheckpoint, work: RerunWork) =>
  task.attempts.length === work.rerun_trials.length &&
  work.rerun_trials.every(
    (trial) =>
      baseline.attempts.some(
        (old) => old.trial_id === trial.trial_id && old.attempt < trial.attempt,
      ) &&
      task.attempts.some(
        (current) => current.trial_id === trial.trial_id && current.attempt === trial.attempt,
      ),
  );

const taskFileInScope = (
  file: z.infer<typeof checkpointFileSchema>,
  selected: Map<string, RerunWork['rerun_trials'][number]>,
) => {
  const parts = file.path.split('/');
  const trial = selected.get(parts[1] ?? '');
  if (parts[0] === 'trials' && (parts[2] !== 'attempts' || parts[3] !== String(trial?.attempt))) {
    return false;
  }
  return taskFilePathAllowed(file.path, parts[0], trial);
};

const taskFilePathAllowed = (path: string, root: string | undefined, trial: unknown) =>
  (!['trials', 'grades', 'judgments'].includes(root ?? '') || Boolean(trial)) &&
  /^(?:trials\/|grades\/|judgments\/|execution\.json$|execution\/|evidence\/|results\/|runtime\.json$)/u.test(
    path,
  );

/** Files keyed by checkpoint path; a path already present must carry identical content. */
const setUnlessDifferent = (
  files: Map<string, z.infer<typeof checkpointFileSchema>>,
  file: z.infer<typeof checkpointFileSchema>,
) => {
  const previous = files.get(file.path);
  if (previous && !isDeepStrictEqual(previous, file)) {
    rejectRerun();
  }
  files.set(file.path, file);
};

const mergedRedaction = (baseline: SavedBaseline, task: TaskCheckpoint) =>
  baseline.redaction_checked && task.redaction_checked
    ? {
        redaction_checked: true,
        ephemeral_redaction_sha256: [
          ...new Set([
            ...(baseline.ephemeral_redaction_sha256 ?? []),
            ...(task.ephemeral_redaction_sha256 ?? []),
          ]),
        ].sort(),
      }
    : {};

const taskAccepted = (baseline: SavedBaseline, task: TaskCheckpoint, work: RerunWork) =>
  sameWork(baseline, task, work) &&
  sameScope(baseline, task) &&
  settled(baseline, task) &&
  rerunTrialsAllocated(baseline, task, work);

export const composeRerunCheckpoint = (
  baseline: SavedBaseline,
  task: TaskCheckpoint,
  { work, execution }: { work: RerunWork; execution: z.infer<typeof checkpointFileSchema> },
) => {
  if (!taskAccepted(baseline, task, work) || execution.path !== 'execution.json') {
    rejectRerun();
  }
  const selected = new Map(work.rerun_trials.map((trial) => [trial.trial_id, trial]));
  const files = new Map(baseline.files.map((file) => [file.path, file]));
  const oldExecution = files.get('execution.json');
  if (!oldExecution) {
    return rejectRerun();
  }
  const oldPath = `actions/${baseline.request_id}/result-execution.json`;
  setUnlessDifferent(files, { ...oldExecution, path: oldPath });
  files.set('execution.json', execution);
  for (const file of task.files) {
    if (!taskFileInScope(file, selected)) {
      rejectRerun();
    }
    setUnlessDifferent(files, { ...file, path: rerunTaskFilePath(work.request_id, file.path) });
  }
  const preserved = { ...task };
  delete preserved.redaction_checked;
  delete preserved.ephemeral_redaction_sha256;
  return workerRerunCheckpointSchema.parse({
    ...preserved,
    kind: 'rerun',
    baseline: work.baseline,
    task_checkpoint: task,
    ...mergedRedaction(baseline, task),
    attempts: baseline.attempts.map(
      (trial) => task.attempts.find((next) => next.trial_id === trial.trial_id) ?? trial,
    ),
    files: [...files.values()].sort((a, b) => a.path.localeCompare(b.path)),
  });
};
