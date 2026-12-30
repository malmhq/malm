import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';

import {
  sandboxRoomWaitSeconds,
  trialEnvCarrier,
  type EvalConfig,
  type EvalScenario,
  type PreparedEvalCandidate,
} from '@malm/eval-contracts';

import { evaluationRuntimeFile } from '../../runtime-file.ts';
import { writeScenarioPreparation } from '../scenarios/scenario-preparation.ts';
import { EvaluationError } from '../errors.ts';
import { harborFailures } from './errors.ts';

const quote = (value: string): string => JSON.stringify(value);

// A provider resolves each carrier from the launcher's environment at sandbox
// creation and names it as the trial does, so every command the agent runs
// inherits the trial's secrets. Only names travel; the values stay in the launcher process.
const providerEnvironmentToml = (provider: boolean, environmentNames: readonly string[]): string =>
  provider && environmentNames.length > 0
    ? `env = { ${environmentNames.map((name) => `${quote(name)} = ${quote(`\${${trialEnvCarrier(name)}}`)}`).join(', ')} }\n`
    : '';

const evaluatedInterfaceOf = (candidate: PreparedEvalCandidate): string => {
  if (candidate.kind === 'plugin') {
    return `Plugin: ${JSON.stringify(candidate.identity.name)} (${candidate.format}); skills: ${JSON.stringify(candidate.inspection.skills)}; MCP servers: ${JSON.stringify(candidate.inspection.mcp_servers)}`;
  }
  return candidate.kind === 'cli'
    ? `CLI executable: ${JSON.stringify(candidate.command)}`
    : `MCP server: ${JSON.stringify(candidate.name)}`;
};

const taskToml = ({
  candidate,
  scenario,
  provider,
  environmentNames,
  cachedInstall,
}: {
  candidate: PreparedEvalCandidate;
  scenario: EvalScenario;
  provider: boolean;
  cachedInstall: boolean;
  environmentNames: readonly string[];
}): string => {
  const mcp =
    candidate.kind === 'mcp-stdio'
      ? `\n[[environment.mcp_servers]]\nname = ${quote(candidate.name)}\ntransport = "stdio"\ncommand = ${quote(candidate.command)}\nargs = ${JSON.stringify(candidate.args)}\n`
      : '';
  // Tags can move during another setup; trials must use the image we inspected.
  const runtime = candidate.runtime.image_id;
  const workingDirectory = candidate.runtime.working_directory;
  const requiredFiles = (scenario.requirements ?? [])
    .filter((requirement) => requirement.kind === 'file')
    .map((requirement) => posix.resolve(workingDirectory, requirement.path));
  const paths = [
    ...new Set([
      ...(posix.resolve(workingDirectory) === '/' ? [] : [posix.resolve(workingDirectory)]),
      ...requiredFiles,
    ]),
  ];
  const artifacts = paths.filter(
    (path) => !paths.some((parent) => parent !== path && path.startsWith(`${parent}/`)),
  );
  const httpMcp =
    candidate.kind === 'mcp-http'
      ? `\n[[environment.mcp_servers]]\nname = ${quote(candidate.name)}\ntransport = "streamable-http"\nurl = ${quote(candidate.url)}\n`
      : '';
  const providerEnvironment = providerEnvironmentToml(provider, environmentNames);
  // Harbor's 600 s environment start limit must not cut a wait for a full provider short,
  // nor an install that runs while the sandbox's snapshot is built.
  const installSeconds = cachedInstall ? 3600 : 0;
  const startLimit = `build_timeout_sec = ${String(600 + sandboxRoomWaitSeconds + installSeconds)}\n`;
  return `[task]\nname = "malm/eval"\n\n[environment]\n${provider ? startLimit + providerEnvironment : `docker_image = ${quote(runtime)}\n`}workdir = ${quote(workingDirectory)}\n${mcp}${httpMcp}\n[[steps]]\nname = "task"\nartifacts = ${JSON.stringify(artifacts)}\n\n[[steps]]\nname = "debrief"\n`;
};

export const writeScenarioTasks = async (input: {
  directory: string;
  evaluationDirectory: string;
  preparationEvidenceDirectory: string;
  config: EvalConfig;
  candidate: PreparedEvalCandidate;
  retainPreparation?: boolean;
  /** A hosted provider builds the image from the shared definition, not from a task image. */
  provider?: boolean;
  /** The trial's own secret names a provider resolves into every sandbox command. */
  environmentNames?: readonly string[];
  /** The candidate install runs while the provider builds the sandbox. */
  cachedInstall?: boolean;
}): Promise<string[]> => {
  const tasks: string[] = [];
  const debriefTemplate = await readFile(
    evaluationRuntimeFile('execution/debrief/feedback-prompt.md'),
    'utf8',
  );
  const evaluatedInterface = evaluatedInterfaceOf(input.candidate);
  for (const scenario of input.config.scenarios) {
    const debriefContext: Record<string, string> = {
      evaluated_interface: evaluatedInterface,
      task_prompt: JSON.stringify(scenario.prompt),
    };
    // Substitute each known marker; any other braces in the template stay literal.
    const debriefInstruction = debriefTemplate.replaceAll(
      /\{\{(evaluated_interface|task_prompt)\}\}/gu,
      (match, name: string) => debriefContext[name] ?? match,
    );
    if (scenario.id === '.' || scenario.id === '..' || /[/\\\0]/u.test(scenario.id)) {
      throw new EvaluationError(harborFailures.scenarioIdInvalid);
    }
    const task = join(input.directory, 'tasks', scenario.id);
    await mkdir(join(task, 'steps', 'task'), { recursive: true, mode: 0o700 });
    await mkdir(join(task, 'steps', 'debrief'), { recursive: true, mode: 0o700 });
    await writeScenarioPreparation({
      evaluationDirectory: input.evaluationDirectory,
      evidenceDirectory: input.preparationEvidenceDirectory,
      taskDirectory: task,
      scenario,
      ...(input.retainPreparation === undefined ? {} : { retain: input.retainPreparation }),
    });
    await writeFile(
      join(task, 'task.toml'),
      taskToml({
        candidate: input.candidate,
        scenario,
        provider: input.provider === true,
        environmentNames: input.environmentNames ?? [],
        cachedInstall: input.cachedInstall === true,
      }),
      { mode: 0o600 },
    );
    await writeFile(join(task, 'steps', 'task', 'instruction.md'), scenario.prompt, {
      mode: 0o600,
    });
    await writeFile(join(task, 'steps', 'debrief', 'instruction.md'), debriefInstruction, {
      mode: 0o600,
    });
    tasks.push(task);
  }
  return tasks;
};
