import { ClockIcon, TerminalIcon, TreeStructureIcon } from '@phosphor-icons/react';

import { agentName, AgentIcons } from '#/components/agent-icons';
import { ExecutionStatus } from '#/components/executions/execution-status';
import type { ExecutionListItem } from '#/components/executions/execution-status';
import { HeaderChip, PageHeader } from '#/components/page-header';
import type { Evaluation } from '#/features/evaluation-detail/evaluation-data';
import { formatDate } from '#/lib/format';

const leadingV = /^v/u;

const interfaceLabel = ({ config }: Evaluation) => {
  const {
    interface: surface,
    source,
    company: {
      product: { name: productName },
    },
  } = config;
  let name = productName;
  if (surface.kind === 'cli') {
    name = surface.command;
  } else if (surface.kind !== 'plugin') {
    name = surface.server_name;
  }
  return source !== undefined && 'version' in source
    ? `${name} v${source.version.replace(leadingV, '')}`
    : name;
};

const agentKinds = ({ config }: Evaluation) => [
  ...new Set(config.agents.trials.map(({ kind }) => kind)),
];

export const EvaluationHeader = ({
  evaluation,
  lastExecution,
}: {
  evaluation: Evaluation;
  lastExecution: ExecutionListItem | null;
}) => (
  <PageHeader
    backTo="/evaluations"
    backLabel="Evaluations"
    status={
      lastExecution === null ? null : (
        <ExecutionStatus status={lastExecution.status} verdict={lastExecution.verdict} />
      )
    }
    title={evaluation.name}
  >
    <HeaderChip icon={<AgentIcons decorative kinds={agentKinds(evaluation)} />}>
      {agentKinds(evaluation).map(agentName).join(', ')}
    </HeaderChip>
    <HeaderChip icon={<TerminalIcon />}>{interfaceLabel(evaluation)}</HeaderChip>
    <HeaderChip icon={<TreeStructureIcon />}>
      {evaluation.config.scenarios.length}{' '}
      {evaluation.config.scenarios.length === 1 ? 'scenario' : 'scenarios'}
    </HeaderChip>
    {lastExecution === null ? null : (
      <HeaderChip icon={<ClockIcon />}>
        Last executed {formatDate(lastExecution.created_at)}
      </HeaderChip>
    )}
  </PageHeader>
);
