import { join, relative } from 'node:path';
import type { EvalRunRecord, TrialRecord } from '@malm/eval-contracts';
import {
  gradingObservationsSchema,
  type FileObservation,
  type GradingObservations,
} from './observations.schema.ts';
import { harborEvidenceLayout } from './harbor/evidence-layout.ts';
import { readCallObservations } from '../agents/read-call-observations.ts';
import { readFileObservations } from './harbor/read-file-observations.ts';
import { readCliInvocations } from './cli-recorder/read-cli-invocations.ts';

type Calls = Awaited<ReturnType<typeof readCallObservations>>;
type Recorded = Awaited<ReturnType<typeof readCliInvocations>>;

interface Run {
  execution: EvalRunRecord;
  trial: TrialRecord;
}

interface TaskFacts extends Run {
  calls: Calls;
  files: FileObservation[];
  recorded: Recorded;
  recorder: Recorded;
}

const resolveTrialConfig = ({ execution, trial }: Run) => {
  const scenario = execution.config.scenarios.find((entry) => entry.id === trial.scenario_id);
  const agent = execution.config.agents[trial.coding_agent_index];
  if (trial.execution_id !== execution.execution_id || !scenario || !agent) {
    throw new Error(
      'Trial identity does not match the saved execution configuration. Preserve the records and correct their association before grading.',
    );
  }
  return { scenario, agent };
};

const recorderCommands = (interfaceValue: EvalRunRecord['config']['interface']) => {
  if (interfaceValue.kind === 'cli') {
    return interfaceValue.command;
  }
  return interfaceValue.kind === 'plugin' ? (interfaceValue.commands ?? []) : [];
};

const assertRecorderEvidence = (
  commands: string | string[],
  recorded: Recorded,
  completed: boolean,
) => {
  // The recorder is authoritative for a completed trial: a shell command can be
  // shadowed or its own trajectory rewritten, while the wrapper's retained
  // invocation cannot. A missing or unreadable recorder directory for a
  // completed trial is a recorder or setup fault, so grade closed rather than
  // trust the candidate's trajectory.
  if (completed && commands.length && (recorded === null || recorded.missing)) {
    throw new Error(
      'CLI_RECORDER_EVIDENCE_MISSING: The completed trial has no readable CLI recorder evidence. The recorder is authoritative for a completed trial; preserve the trial evidence and repair the recorder setup before grading.',
    );
  }
};

const isActive = (trial: TrialRecord) => trial.status === 'running' || trial.status === 'queued';

const readRecorder = async (directory: string, root: string, run: Run) => {
  const active = isActive(run.trial);
  const commands = recorderCommands(run.execution.config.interface);
  const recorded = commands.length
    ? await readCliInvocations(
        directory,
        join(root, harborEvidenceLayout.taskAgentDirectory, 'cli-invocations'),
        { command: commands, active },
      )
    : null;
  const completed = run.trial.status === 'completed';
  assertRecorderEvidence(commands, recorded, completed);
  // A failed or stopped trial may legitimately have no recorder invocation, so
  // its retained shell evidence remains a fallback. The shell text output fix is
  // confined to that path and never widens trust for a completed trial.
  return { recorded, recorder: completed ? recorded : recorded?.calls.length ? recorded : null };
};

// A stopped trial may have a readable but unfinished call ledger.
const stoppedLedgerCoverage = ({ execution, trial, calls }: TaskFacts) =>
  ['mcp-stdio', 'mcp-http', 'plugin'].includes(execution.config.interface.kind) &&
  trial.status !== 'completed' &&
  calls.call_coverage === 'complete'
    ? { call_coverage: 'partial' as const }
    : {};

const recorderCoverage = ({ execution, trial, calls, recorded, recorder }: TaskFacts) => {
  const completed = trial.status === 'completed';
  if (recorder) {
    const trusted =
      completed &&
      (execution.config.interface.kind === 'cli' || calls.call_coverage === 'complete');
    return { cli: recorder.calls, call_coverage: trusted ? recorder.coverage : 'partial' };
  }
  return recorded && !completed ? { call_coverage: 'partial' as const } : {};
};

const gradingLimitations = ({ execution, calls, files, recorded, recorder }: TaskFacts) => [
  ...(recorder && execution.config.interface.kind === 'cli' ? [] : calls.limitations),
  ...(recorded?.limitations ?? []),
  ...files.flatMap((file) => (file.limitation ? [`${file.path}: ${file.limitation}`] : [])),
];

/** Assemble task-phase facts from retained evidence. Debrief actions never enter grading. */
export const readGradingEvidence = async (
  directory: string,
  execution: EvalRunRecord,
  trial: TrialRecord,
): Promise<GradingObservations> => {
  const run = { execution, trial };
  const { scenario, agent } = resolveTrialConfig(run);
  if (!trial.harbor_directory) {
    return gradingObservationsSchema.parse({
      shell: [],
      cli: [],
      mcp: [],
      files: [],
      call_coverage: 'unavailable',
      call_count_evidence: [],
      limitations: ['This trial has no recorded runtime evidence directory.'],
    });
  }
  const root = relative(directory, trial.harbor_directory);
  const active = isActive(trial);
  const [calls, files] = await Promise.all([
    readCallObservations({
      directory,
      path: join(root, harborEvidenceLayout.taskTrajectory),
      target: execution.config.interface,
      active,
      agent: agent.kind,
      candidate: execution.candidate,
    }),
    readFileObservations(directory, join(root, harborEvidenceLayout.taskArtifacts), {
      requirements: scenario.requirements ?? [],
      workingDirectory: execution.candidate.runtime.working_directory,
      active,
    }),
  ]);
  const facts: TaskFacts = {
    ...run,
    calls,
    files,
    ...(await readRecorder(directory, root, run)),
  };
  return gradingObservationsSchema.parse({
    ...calls,
    ...stoppedLedgerCoverage(facts),
    ...recorderCoverage(facts),
    files,
    call_count_evidence: [
      { path: join(root, harborEvidenceLayout.taskTrajectory), pointer: '/steps' },
      ...calls.mcp.flatMap((call) => call.evidence),
      ...(calls.native_tools ?? []).flatMap((call) => call.evidence),
    ],
    limitations: gradingLimitations(facts),
  });
};
