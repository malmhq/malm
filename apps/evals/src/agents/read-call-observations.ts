import {
  isMcpInterface,
  type EvalInterface,
  type PreparedEvalCandidate,
} from '@malm/eval-contracts';
import type { GradingObservations } from '../evidence/observations.schema.ts';
import { readHarborTrajectory } from '../evidence/harbor/read-harbor-evidence.ts';
import { readCodexCallObservations } from './codex/read-call-observations.ts';
import { readClaudeCallObservations } from './claude/read-call-observations.ts';
import { readOpenCodeCallObservations } from './opencode/read-call-observations.ts';
import { interpretShellSubmissions } from './shared/interpret-shell-submissions.ts';
import { readSkillUses } from './shared/read-skill-uses.ts';
import { readCallOrdering } from './shared/read-call-ordering.ts';
import {
  emptyCallObservations,
  type CallObservations,
  type TaskTrajectory,
} from './shared/call-observation-helpers.ts';
import { failedMcpBatchSchema } from './shared/call-observation-helpers.schema.ts';

type CallReading = Pick<
  GradingObservations,
  'shell' | 'cli' | 'mcp' | 'native_tools' | 'skills' | 'call_coverage' | 'limitations'
>;

interface ReadOptions {
  directory: string;
  path: string;
  target: EvalInterface;
  active: boolean;
  agent: string;
  candidate?: PreparedEvalCandidate;
}

/** The selected agent's reader, or null when its call observations are not verified yet. */
const selectReader = (
  options: ReadOptions,
  source: TaskTrajectory,
): (() => Promise<CallObservations>) | null => {
  const { directory, path, target, agent, candidate } = options;
  if (agent === 'codex') {
    return () => readCodexCallObservations({ directory, path, target, source });
  }
  if (agent === 'claude') {
    return () => readClaudeCallObservations(directory, target, source);
  }
  if (agent === 'opencode') {
    const pluginServers = candidate?.kind === 'plugin' ? candidate.inspection.mcp_servers : [];
    return () => readOpenCodeCallObservations({ directory, target, source, pluginServers });
  }
  return null;
};

const markFailedMcpBatches = (observations: CallObservations): void => {
  for (const call of observations.mcp) {
    if (call.output_complete && failedMcpBatchSchema.safeParse(call.output).success) {
      call.success = false;
    }
  }
};

/** Report plugin MCP calls under their logical server names and drop unrelated servers. */
const mapPluginServers = (
  observations: CallObservations,
  candidate: Extract<PreparedEvalCandidate, { kind: 'plugin' }>,
): void => {
  for (const call of observations.mcp) {
    const logical = candidate.inspection.mcp_servers.find(
      (name) => call.server === `plugin_${candidate.identity.name}_${name}`,
    );
    if (logical) {
      call.server = logical;
    }
  }
  observations.mcp = observations.mcp.filter((call) =>
    candidate.inspection.mcp_servers.includes(call.server),
  );
};

const coverageFor = (
  options: ReadOptions,
  interpreted: Pick<CallObservations, 'call_coverage'>,
): CallObservations['call_coverage'] => {
  const { target, active, agent } = options;
  if (isMcpInterface(target) && !active && agent !== 'codex') {
    return 'complete';
  }
  return active ? 'partial' : interpreted.call_coverage;
};

const unavailable = (
  options: ReadOptions,
  source: Awaited<ReturnType<typeof readHarborTrajectory>>,
): CallReading => ({
  ...emptyCallObservations(),
  call_coverage: 'unavailable',
  limitations: [
    source.status !== 'available'
      ? `Task trajectory is ${source.status}: ${source.reason}.`
      : `Call observations for ${options.agent} have not been verified yet. Native evidence is retained.`,
  ],
});

/** Read Harbor once, then delegate interpretation to the selected agent. */
export const readCallObservations = async (options: ReadOptions): Promise<CallReading> => {
  const { directory, path, target, active, candidate } = options;
  const source = await readHarborTrajectory(directory, path, active);
  const reader = source.status === 'available' ? selectReader(options, source) : null;
  if (source.status !== 'available' || !reader) {
    return unavailable(options, source);
  }
  const observations = await reader();
  markFailedMcpBatches(observations);
  if (candidate?.kind === 'plugin') {
    mapPluginServers(observations, candidate);
    observations.skills = readSkillUses(source, candidate);
  }
  const interpreted = await interpretShellSubmissions(
    observations,
    target.kind === 'cli' ? target.command : null,
  );
  readCallOrdering(interpreted, source);
  // Codex checks native task-turn coverage because exec may contain nested
  // MCP calls absent from Harbor. Never overwrite that reader's uncertainty.
  // CLI coverage comes from its executable wrapper instead of shell history.
  return { ...interpreted, call_coverage: coverageFor(options, interpreted) };
};
