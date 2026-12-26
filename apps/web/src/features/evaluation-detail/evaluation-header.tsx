import { Badge } from '@malmhq/design-system';
import { ClockIcon, TerminalIcon, TreeStructureIcon } from '@phosphor-icons/react';

import { agentName, AgentIcons } from '#/components/agent-icons';
import { StatusChip } from '#/components/executions/execution-status';
import type { ExecutionListItem } from '#/components/executions/execution-status';
import { PageHeader } from '#/components/page-header';
import type { Evaluation } from '#/features/evaluation-detail/evaluation-data';
import { formatDate, interfaceLabel } from '#/lib/format';

const agentKinds = ({ config }: Evaluation) => [
  ...new Set(config.agents.trials.map(({ harness }) => harness)),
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
    <Badge variant="chip">
      <AgentIcons decorative kinds={agentKinds(evaluation)} />
      {agentKinds(evaluation).map(agentName).join(', ')}
    </Badge>
    <Badge variant="chip">
      <TerminalIcon />
      {interfaceLabel(evaluation.config)}
    </Badge>
    <Badge variant="chip">
      <TreeStructureIcon />
      {evaluation.config.scenarios.length}{' '}
      {evaluation.config.scenarios.length === 1 ? 'scenario' : 'scenarios'}
    </Badge>
    {lastExecution === null ? null : (
      <Badge variant="chip">
        <ClockIcon />
        Last executed {formatDate(lastExecution.created_at)}
      </Badge>
    )}
  </PageHeader>
);
