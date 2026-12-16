import type { FailureDetail } from '../execution/errors.ts';

const execution = (code: string, message: string, hint: string): FailureDetail => ({
  code,
  stage: 'execution',
  message,
  hint,
});

export const supervisionErrors = {
  recoveryTraceMismatch: (): FailureDetail =>
    execution(
      'EVAL_RECOVERY_TRACE_MISMATCH',
      'Recovery trace differs from its native attempt.',
      'Preserve the native attempt and its recovery trace, then start a new execution instead of reusing this evidence.',
    ),
  controllerEvidenceNotSealed: (): FailureDetail =>
    execution(
      'EVAL_CONTROLLER_EVIDENCE_NOT_SEALED',
      'Controller evidence is not sealed and bounded.',
      'Preserve the evidence file and start a new execution. Do not edit or replace sealed controller evidence.',
    ),
  controllerEvidenceChanged: (): FailureDetail =>
    execution(
      'EVAL_CONTROLLER_EVIDENCE_CHANGED',
      'Controller evidence changed while reading.',
      'Preserve the evidence file, stop other writers to the execution directory and start a new execution.',
    ),
  controllerDirectoryNotPrivate: (): FailureDetail =>
    execution(
      'EVAL_CONTROLLER_DIRECTORY_NOT_PRIVATE',
      'Controller evidence directory is not private.',
      'Restrict the evidence directory to its owner (mode 0700) and start a new execution.',
    ),
  controllerEvidenceOversized: (): FailureDetail =>
    execution(
      'EVAL_CONTROLLER_EVIDENCE_OVERSIZED',
      'Controller evidence is oversized.',
      'Reduce the controller output below the evidence size limit, then start a new execution.',
    ),
  workerDirectoryNotPrivate: (): FailureDetail =>
    execution(
      'EVAL_WORKER_DIRECTORY_NOT_PRIVATE',
      'Worker directory must be private, owned and free of symlinks.',
      'Restrict the worker directory to its owner (mode 0700), remove symlinks from it and retry.',
    ),
};
