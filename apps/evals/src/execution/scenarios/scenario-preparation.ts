import { chmod, lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { EvalScenario } from '@malm/eval-contracts';
import { errorCode } from '@malm/os-compat';
import { EvaluationError } from '../errors.ts';
import { executionFailures } from '../errors.catalogue.ts';

interface PreparationEntry {
  path: string;
  bytes: Buffer | null;
  mode: number;
}

interface PreparationReader {
  root: string;
  scenarioId: string;
  entries: PreparationEntry[];
}

const locate = async ({ root, scenarioId }: PreparationReader, path: string) => {
  const target = resolve(root, path);
  const within = relative(root, target);
  if (isAbsolute(path) || !within || within === '..' || within.startsWith(`..${sep}`)) {
    throw new EvaluationError(executionFailures.preparationPathOutsideFolder(scenarioId, path));
  }
  if ((await realpath(target)) !== target) {
    throw new EvaluationError(executionFailures.preparationPathSymlink(scenarioId, path));
  }
  return target;
};

const retain = async (
  reader: PreparationReader,
  source: string,
  destination: string,
): Promise<void> => {
  const stat = await lstat(source);
  if (stat.isDirectory()) {
    reader.entries.push({ path: destination, bytes: null, mode: 0o755 });
    for (const name of await readdir(source)) {
      await retain(reader, join(source, name), join(destination, name));
    }
  } else if (stat.isFile()) {
    reader.entries.push({
      path: destination,
      bytes: await readFile(source),
      mode: 0o644 | (stat.mode & 0o111),
    });
  } else {
    throw new EvaluationError(executionFailures.preparationSpecialFile(reader.scenarioId, source));
  }
};

const retainDirectory = async (reader: PreparationReader, directory: string) => {
  const source = await locate(reader, directory);
  if (!(await lstat(source)).isDirectory()) {
    throw new EvaluationError(executionFailures.preparationDirectoryNotFolder(reader.scenarioId));
  }
  await retain(reader, source, 'files');
  if (
    reader.entries.some((entry) =>
      ['files/setup.sh', 'files/.malm-preparation.sh'].includes(entry.path),
    )
  ) {
    throw new EvaluationError(executionFailures.preparationScriptReserved(reader.scenarioId));
  }
};

const retainScript = async (reader: PreparationReader, script: string) => {
  const source = await locate(reader, script);
  if (!(await lstat(source)).isFile()) {
    throw new EvaluationError(executionFailures.preparationScriptNotFile(reader.scenarioId));
  }
  await retain(reader, source, 'script.sh');
};

const retainPreparation = async (
  reader: PreparationReader,
  preparation: { directory?: string | undefined; script?: string | undefined },
) => {
  try {
    if (preparation.directory) {
      await retainDirectory(reader, preparation.directory);
    }
    if (preparation.script) {
      await retainScript(reader, preparation.script);
    }
  } catch (error) {
    const code = errorCode(error);
    if (code !== undefined) {
      throw new EvaluationError(
        executionFailures.preparationInputsUnreadable(reader.scenarioId, code),
        { cause: error },
      );
    }
    throw error;
  }
};

/** Only explicitly selected local inputs are retained; symlinks cannot import other host files. */
export const readScenarioPreparation = async (directory: string, scenario: EvalScenario) => {
  const preparation = scenario.preparation;
  if (!preparation) {
    return [];
  }
  const reader: PreparationReader = {
    root: await realpath(directory),
    scenarioId: scenario.id,
    entries: [],
  };
  await retainPreparation(reader, preparation);
  return reader.entries;
};

interface PreparationLocations {
  retained: string;
  workdir: string;
  retain: boolean;
}

const writeEntry = async (entry: PreparationEntry, locations: PreparationLocations) => {
  const saved = join(locations.retained, entry.path);
  const staged = join(
    locations.workdir,
    entry.path === 'script.sh' ? '.malm-preparation.sh' : relative('files', entry.path),
  );
  if (entry.bytes === null) {
    if (locations.retain) {
      await mkdir(saved, { recursive: true, mode: 0o700 });
    }
    await mkdir(staged, { recursive: true, mode: entry.mode });
    // The controller's umask masks mkdir/writeFile modes; the sandbox user needs the intended ones.
    await chmod(staged, entry.mode);
    return;
  }
  if (locations.retain) {
    await mkdir(dirname(saved), { recursive: true, mode: 0o700 });
    await writeFile(saved, entry.bytes, { mode: 0o600 });
  }
  await mkdir(dirname(staged), { recursive: true, mode: 0o755 });
  await writeFile(staged, entry.bytes, { mode: entry.mode });
  await chmod(staged, entry.mode);
};

// Harbor bind-mounts agent logs, so setup output survives even if setup fails
// before normal artifact collection. No prompt or model call performs setup.
const writeSetupScript = async (workdir: string) => {
  const path = join(workdir, 'setup.sh');
  await writeFile(
    path,
    [
      '#!/usr/bin/env bash',
      'exec 3>&2',
      'exec >>/logs/agent/scenario-preparation.log 2>&1',
      'printf "%s preparation started\\n" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"',
      'bash ./.malm-preparation.sh',
      'status=$?',
      'rm -f ./.malm-preparation.sh',
      'printf "%s preparation exited %s\\n" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$status"',
      // Harbor reports only this script's stderr, so surface the log tail there.
      'if [ "$status" -ne 0 ]; then tail -n 20 /logs/agent/scenario-preparation.log >&3; fi',
      'exit "$status"',
      '',
    ].join('\n'),
    { mode: 0o755 },
  );
  // writeFile's mode applies only on create; a staged setup.sh may already exist.
  await chmod(path, 0o755);
};

/** Freeze source bytes once per scenario; Harbor copies them separately into each trial. */
export const writeScenarioPreparation = async (input: {
  evaluationDirectory: string;
  evidenceDirectory: string;
  taskDirectory: string;
  scenario: EvalScenario;
  retain?: boolean;
}) => {
  const entries = await readScenarioPreparation(input.evaluationDirectory, input.scenario);
  if (!input.scenario.preparation) {
    return;
  }
  const locations: PreparationLocations = {
    retained: join(input.evidenceDirectory, input.scenario.id),
    workdir: join(input.taskDirectory, 'steps/task/workdir'),
    retain: input.retain !== false,
  };
  if (locations.retain) {
    await mkdir(locations.retained, { recursive: true, mode: 0o700 });
  }
  await mkdir(locations.workdir, { recursive: true, mode: 0o700 });
  for (const entry of entries) {
    await writeEntry(entry, locations);
  }
  if (input.scenario.preparation.script) {
    await writeSetupScript(locations.workdir);
  }
};
