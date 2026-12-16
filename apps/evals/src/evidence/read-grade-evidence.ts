import { join, relative } from 'node:path';
import type {
  EvalConfig,
  EvalInterface,
  EvalExecutionRecord,
  TrialRecord,
} from '@malm/eval-contracts';
import { gradingObservationsSchema, type GradingObservations } from './observations.schema.ts';
import { harborEvidenceLayout } from './harbor/evidence-layout.ts';
import { readCallObservations } from '../agents/read-call-observations.ts';
import { readFileObservations } from './harbor/read-file-observations.ts';
import { readCliInvocations } from './cli-recorder/read-cli-invocations.ts';

type CallObservations = Awaited<ReturnType<typeof readCallObservations>>;
type FileObservations = Awaited<ReturnType<typeof readFileObservations>>;
type RecordedInvocations = NonNullable<Awaited<ReturnType<typeof readCliInvocations>>>;
type Recording = { recorded: RecordedInvocations | null; recorder: RecordedInvocations | null };

const trialSubjects = (
  execution: { execution_id: string; config: EvalConfig },
  trial: TrialRecord,
) => {
  const scenario = execution.config.scenarios.find((entry) => entry.id === trial.scenario_id);
  const agent = execution.config.agents.trials[trial.coding_agent_index];
  if (trial.execution_id !== execution.execution_id || !scenario || !agent) {
    throw new Error(
      'Trial identity does not match the saved execution configuration. Preserve the records and correct their association before grading.',
    );
  }
  return { scenario, agent };
};

const cliCommandsFor = (target: EvalInterface) =>
  target.kind === 'cli' ? target.command : target.kind === 'plugin' ? (target.commands ?? []) : [];

const readRecording = async (input: {
  directory: string;
  root: string;
  target: EvalInterface;
  active: boolean;
  completed: boolean;
}): Promise<Recording> => {
  const cliCommands = cliCommandsFor(input.target);
  if (!cliCommands.length) {
    return { recorded: null, recorder: null };
  }
  const recorded = await readCliInvocations(
    input.directory,
    join(input.root, harborEvidenceLayout.taskAgentDirectory, 'cli-invocations'),
    { command: cliCommands, active: input.active },
  );
  // The recorder is authoritative for a completed trial: a shell command can be
  // shadowed or its own trajectory rewritten, while the wrapper's retained
  // invocation cannot. A missing or unreadable recorder directory for a
  // completed trial is a recorder or setup fault, so grade closed rather than
  // trust the candidate's trajectory.
  if (input.completed && (recorded === null || recorded.missing)) {
    throw new Error(
      'CLI_RECORDER_EVIDENCE_MISSING: The completed trial has no readable CLI recorder evidence. The recorder is authoritative for a completed trial; preserve the trial evidence and repair the recorder setup before grading.',
    );
  }
  // A failed or stopped trial may legitimately have no recorder invocation, so
  // its retained shell evidence remains a fallback. The shell text output fix is
  // confined to that path and never widens trust for a completed trial.
  return { recorded, recorder: input.completed || recorded?.calls.length ? recorded : null };
};

const callLedgerInterfaces = new Set<EvalInterface['kind']>(['mcp-stdio', 'mcp-http', 'plugin']);

const recorderCoverage = (
  recorder: RecordedInvocations,
  input: { target: EvalInterface; completed: boolean; calls: CallObservations },
) =>
  input.completed && (input.target.kind === 'cli' || input.calls.call_coverage === 'complete')
    ? recorder.coverage
    : 'partial';

const callOverrides = (
  input: Recording & { target: EvalInterface; completed: boolean; calls: CallObservations },
) => {
  if (input.recorder) {
    return { cli: input.recorder.calls, call_coverage: recorderCoverage(input.recorder, input) };
  }
  // A stopped trial may have a readable but unfinished call ledger.
  const unfinishedLedger =
    callLedgerInterfaces.has(input.target.kind) && input.calls.call_coverage === 'complete';
  return !input.completed && (input.recorded || unfinishedLedger)
    ? { call_coverage: 'partial' as const }
    : {};
};

const gradingLimitations = (
  input: Recording & { target: EvalInterface; calls: CallObservations; files: FileObservations },
) => [
  ...(input.recorder && input.target.kind === 'cli' ? [] : input.calls.limitations),
  ...(input.recorded?.limitations ?? []),
  ...input.files.flatMap((file) => (file.limitation ? [`${file.path}: ${file.limitation}`] : [])),
];

/** Assemble task-phase facts from retained evidence. Debrief actions never enter grading. */
export const readGradingEvidence = async (
  directory: string,
  execution: EvalExecutionRecord,
  trial: TrialRecord,
): Promise<GradingObservations> => {
  const { scenario, agent } = trialSubjects(execution, trial);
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
  const active = trial.status === 'running' || trial.status === 'queued';
  const target = execution.config.interface;
  const [calls, files] = await Promise.all([
    readCallObservations({
      directory,
      path: join(root, harborEvidenceLayout.taskTrajectory),
      target,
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
  const completed = trial.status === 'completed';
  const recording = await readRecording({ directory, root, target, active, completed });
  return gradingObservationsSchema.parse({
    ...calls,
    ...callOverrides({ ...recording, target, completed, calls }),
    files,
    call_count_evidence: [
      { path: join(root, harborEvidenceLayout.taskTrajectory), pointer: '/steps' },
      ...calls.mcp.flatMap((call) => call.evidence),
      ...(calls.native_tools ?? []).flatMap((call) => call.evidence),
    ],
    limitations: gradingLimitations({ ...recording, target, calls, files }),
  });
};
