import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { sha256 } from '@malm/contracts';
import type { EvalConfig, PreparedEvalCandidate } from '@malm/eval-contracts';
import { evaluationRuntimeFile } from '../../runtime-file.ts';

/**
 * Malm-controlled tooling for the recorder's candidate-stage steps. When absent
 * (host Docker), the steps fall back to PATH lookup in the candidate image.
 */
export type RecorderTooling = {
  mount: string;
  sh: string;
  mkdir: string;
  chown: string;
  mv: string;
  dirname: string;
  cp: string;
  chmod: string;
};

const wrapCommand = (command: string, tooling?: RecorderTooling) =>
  `candidate="$(command -v ${command})" && test -n "$candidate" && ${tooling?.mv ?? 'mv'} "$candidate" "$(${tooling?.dirname ?? 'dirname'} "$candidate")/.malm-real-${command}" && ${tooling?.cp ?? 'cp'} /opt/malm-cli-recorder.mjs "$candidate" && ${tooling?.chmod ?? 'chmod'} 755 "$candidate"`;

/** The isolated builder's recorder step for a candidate image it builds. */
export const cliRecorderInstructions = (
  commands: string[],
  tooling?: RecorderTooling,
): string[] => [
  'USER root',
  'COPY cli-recorder.mjs /opt/malm-cli-recorder.mjs',
  // Local readiness runs without Harbor's agent-log mount.
  tooling
    ? `RUN --network=none ${tooling.mount} ${JSON.stringify([tooling.sh, '-ec', `${tooling.mkdir} -p /logs/agent && ${tooling.chown} malm:malm /logs/agent`])}`
    : 'RUN mkdir -p /logs/agent && chown malm:malm /logs/agent',
  ...commands.map((command) =>
    tooling
      ? `RUN --network=none ${tooling.mount} ${JSON.stringify([tooling.sh, '-ec', wrapCommand(command, tooling)])}`
      : `RUN ${wrapCommand(command)}`,
  ),
  'USER malm',
];

/**
 * The recorder identity a candidate image from the isolated builder carries.
 * Local sandboxes wrap the command through their install plan instead.
 */
export const cliRecorderMetadata = (
  baseImageId: string,
  commands: readonly string[],
  script: Uint8Array,
): NonNullable<PreparedEvalCandidate['runtime']['cli_recorder']> => ({
  protocol: 'cli_recorder_v1',
  commands: [...commands],
  script_sha256: sha256(script),
  base_image_id: baseImageId,
});

export const recorderCommandsFor = (config: EvalConfig, candidate: PreparedEvalCandidate) => {
  const commands =
    candidate.kind === 'cli'
      ? [candidate.command]
      : config.interface.kind === 'plugin'
        ? (config.interface.commands ?? [])
        : [];
  if (new Set(commands).size !== commands.length) {
    throw new Error('CLI recorder commands must be unique.');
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
      throw new Error(
        'The recorded commands or install script changed after preparation. Run malm eval setup again before starting a new execution.',
      );
    }
    return;
  }
  if (await imageRecorderDiffers(candidate, commands)) {
    throw new Error(
      'Prepared CLI recorder is missing or differs from the current runtime. Run malm eval setup again before starting a new execution.',
    );
  }
};
