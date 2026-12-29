import { EvaluationError } from '../../execution/errors.ts';
import { preparationErrors } from '../errors.ts';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { sha256 } from '@malm/contracts';
import type { EvalConfig, PreparedEvalCandidate } from '@malm/eval-contracts';
import { evaluationRuntimeFile } from '../../runtime-file.ts';

export const recorderCommandsFor = (config: EvalConfig, candidate: PreparedEvalCandidate) => {
  const pluginCommands =
    config.interface.kind === 'plugin' ? (config.interface.commands ?? []) : [];
  const commands = candidate.kind === 'cli' ? [candidate.command] : pluginCommands;
  if (new Set(commands).size !== commands.length) {
    throw new EvaluationError(preparationErrors.recorderCommandsNotUnique());
  }
  return commands;
};

/** The install plan no longer matches the commands or script preparation recorded. */
const installRecorderDiffers = (
  install: NonNullable<PreparedEvalCandidate['install']>,
  commands: readonly string[],
) =>
  !isDeepStrictEqual(install.commands, commands) ||
  install.sha256 !== sha256(new TextEncoder().encode(install.script));

/** A builder-produced recorder image is missing or differs from the current runtime. */
const imageRecorderDiffers = async (
  candidate: PreparedEvalCandidate,
  commands: readonly string[],
) => {
  const recorder = candidate.runtime.cli_recorder;
  if (!commands.length && !recorder) {
    return false;
  }
  return (
    !recorder ||
    !isDeepStrictEqual(recorder.commands, commands) ||
    recorder.base_image_id === candidate.runtime.image_id ||
    recorder.script_sha256 !==
      sha256(await readFile(evaluationRuntimeFile('evidence/cli-recorder/cli-recorder.mjs')))
  );
};

/**
 * A candidate that installs inside its sandbox carries the recorder in its
 * install plan: every trial wraps the configured commands after setup, so the
 * plan's commands and script hash are what execution verifies. A candidate from
 * the isolated builder still carries a recorder identity of its own image.
 */
export const requireCliRecorderRuntime = async (
  config: EvalConfig,
  candidate: PreparedEvalCandidate,
) => {
  const commands = recorderCommandsFor(config, candidate);
  if (candidate.install) {
    if (installRecorderDiffers(candidate.install, commands)) {
      throw new EvaluationError(preparationErrors.recorderChangedAfterPreparation());
    }
    return;
  }
  if (await imageRecorderDiffers(candidate, commands)) {
    throw new EvaluationError(preparationErrors.recorderMissing());
  }
};
