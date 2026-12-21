import { Link } from '@tanstack/react-router';

import { AgentIcons } from '#/components/agent-icons';
import { ExecutionStatus } from '#/components/executions/execution-status';
import type { components } from '#/lib/api-schema.gen';
import { formatDate } from '#/lib/format';

export type Evaluation = components['schemas']['evaluationList']['items'][number];

const evaluationParams = (evaluation: string) => ({ evaluation });

const agentKinds = (evaluation: Evaluation) => evaluation.agents.map((agent) => agent.kind);

/** One evaluation: name, scenario count, agents and its last execution. */
export const EvaluationRow = ({ evaluation }: { evaluation: Evaluation }) => (
  <li>
    <Link
      className="hover:bg-muted-subtle flex flex-col gap-1 rounded-md px-3 py-3 md:h-16 md:flex-row md:items-center md:gap-0 md:px-2 md:py-0"
      params={evaluationParams(evaluation.id)}
      to="/evaluations/$evaluation"
    >
      <span className="text-sm md:flex-1 md:px-2">{evaluation.name}</span>
      <span className="text-muted-foreground md:text-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs md:contents md:text-sm">
        <span className="md:w-30 md:px-2">
          {evaluation.scenario_count} {evaluation.scenario_count === 1 ? 'scenario' : 'scenarios'}
        </span>
        <span className="md:w-26 md:px-2">
          <AgentIcons kinds={agentKinds(evaluation)} />
        </span>
        <span className="flex items-center gap-2 md:w-68 md:px-2">
          {evaluation.last_executed_at === null || evaluation.last_execution_status === null ? (
            'Never run'
          ) : (
            <>
              <ExecutionStatus
                status={evaluation.last_execution_status}
                verdict={evaluation.last_execution_verdict}
              />
              Last executed {formatDate(evaluation.last_executed_at)}
            </>
          )}
        </span>
      </span>
    </Link>
  </li>
);
