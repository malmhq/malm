import { Link } from '@tanstack/react-router';

import { AgentIcons } from '#/components/agent-icons';
import { ExecutionStatus } from '#/components/executions/execution-status';
import type { components } from '#/lib/api-schema.gen';
import { formatDate } from '#/lib/format';

export type Evaluation = components['schemas']['evaluationList']['items'][number];

const evaluationParams = (evaluation: string) => ({ evaluation });

const agentKinds = (evaluation: Evaluation) => evaluation.agents.map((agent) => agent.kind);

const scenarioText = (evaluation: Evaluation) =>
  `${evaluation.scenario_count} ${evaluation.scenario_count === 1 ? 'scenario' : 'scenarios'}`;

const LastExecuted = ({ evaluation }: { evaluation: Evaluation }) =>
  evaluation.last_executed_at === null
    ? 'Never run'
    : `Last executed ${formatDate(evaluation.last_executed_at)}`;

const RowStatus = ({ evaluation }: { evaluation: Evaluation }) =>
  evaluation.last_executed_at === null || evaluation.last_execution_status === null ? null : (
    <ExecutionStatus
      status={evaluation.last_execution_status}
      verdict={evaluation.last_execution_verdict}
    />
  );

/** One evaluation: name, scenario count, agents and its last execution. A table row on desktop, a stacked card on mobile. */
export const EvaluationRow = ({ evaluation }: { evaluation: Evaluation }) => (
  <li>
    <Link
      className="hover:bg-muted-subtle block rounded-md"
      params={evaluationParams(evaluation.id)}
      to="/evaluations/$evaluation"
    >
      <span className="flex items-center gap-3 px-2 py-3 md:hidden">
        <RowStatus evaluation={evaluation} />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-medium">{evaluation.name}</span>
          <span className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span>{scenarioText(evaluation)}</span>
            <AgentIcons kinds={agentKinds(evaluation)} />
            <span>
              <LastExecuted evaluation={evaluation} />
            </span>
          </span>
        </span>
      </span>
      <span className="hidden h-16 items-center px-2 text-sm md:flex">
        <span className="flex-1 p-2">{evaluation.name}</span>
        <span className="w-30 p-2">{scenarioText(evaluation)}</span>
        <span className="w-26 px-2">
          <AgentIcons kinds={agentKinds(evaluation)} />
        </span>
        <span className="flex w-68 items-center gap-2 px-2">
          <RowStatus evaluation={evaluation} />
          <LastExecuted evaluation={evaluation} />
        </span>
      </span>
    </Link>
  </li>
);
