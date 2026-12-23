import { ClockIcon, TerminalIcon, TreeStructureIcon } from '@phosphor-icons/react';

import { agentName, AgentIcons } from '#/components/agent-icons';
import { StatusChip } from '#/components/executions/execution-status';
import type { ExecutionListItem } from '#/components/executions/execution-status';
import { HeaderChip, PageHeader } from '#/components/page-header';
import type { Evaluation } from '#/features/evaluation-detail/evaluation-data';
import { formatDate, interfaceLabel } from '#/lib/format';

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
    status={lastExecution === null ? null : <StatusChip kind={lastExecution.mark} />}
    title={evaluation.name}
  >
    <HeaderChip icon={<AgentIcons decorative kinds={agentKinds(evaluation)} />}>
      {agentKinds(evaluation).map(agentName).join(', ')}
    </HeaderChip>
    <HeaderChip icon={<TerminalIcon />}>{interfaceLabel(evaluation.config)}</HeaderChip>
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
