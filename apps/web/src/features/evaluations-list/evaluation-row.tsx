import { Link } from '@tanstack/react-router';

import { AgentIcons } from '#/components/agent-icons';
import { ExecutionStatus } from '#/components/executions/execution-status';
import type { components } from '#/lib/api-schema.gen';
import { formatDate } from '#/lib/format';

export type Evaluation = components['schemas']['evaluationList']['items'][number];

const evaluationParams = (evaluation: string) => ({ evaluation });

const agentKinds = (evaluation: Evaluation) => evaluation.agents.map((agent) => agent.kind);

/** One evaluation: name, scenario count, agents and its last execution. A table row on desktop, a stacked card on mobile. */
export const EvaluationRow = ({ evaluation }: { evaluation: Evaluation }) => {
  const lastStatus = evaluation.last_execution_status;
  const executed = evaluation.last_executed_at !== null && lastStatus !== null;
  return (
    <li>
      <Link
        className="flex items-center gap-3 rounded-md px-2 py-3 hover:bg-muted-subtle md:h-16 md:scroll-mt-15 md:gap-0 md:py-0"
        params={evaluationParams(evaluation.id)}
        to="/evaluations/$evaluation"
      >
        {executed ? (
          <span className="md:order-4 md:ml-2">
            <ExecutionStatus status={lastStatus} verdict={evaluation.last_execution_verdict} />
          </span>
        ) : null}
        <span className="flex min-w-0 flex-1 flex-col gap-1 md:contents">
          <span className="text-sm font-medium md:order-1 md:flex-1 md:p-2 md:font-normal">
            {evaluation.name}
          </span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground md:contents md:text-sm md:text-foreground">
            <span className="md:order-2 md:w-30 md:p-2">
              {evaluation.scenario_count}{' '}
              {evaluation.scenario_count === 1 ? 'scenario' : 'scenarios'}
            </span>
            <span className="md:order-3 md:w-26 md:px-2">
              <AgentIcons kinds={agentKinds(evaluation)} />
            </span>
            <span
              className={executed ? 'md:order-5 md:w-60.5 md:pl-2' : 'md:order-5 md:w-68 md:px-2'}
            >
              {evaluation.last_executed_at === null
                ? 'Never run'
                : `Last executed ${formatDate(evaluation.last_executed_at)}`}
            </span>
          </span>
        </span>
      </Link>
    </li>
  );
};
