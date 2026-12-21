import { Badge } from '@malmhq/design-system';
import { groupByDate } from '#/features/evaluation-executions/group-by-date';
import type { components } from '#/lib/api-schema.gen';

type Execution = components['schemas']['executionList']['items'][number];

const outcome = (execution: Execution) => {
  if (execution.verdict === 'passed') {
    return { label: 'Passed', variant: 'success' } as const;
  }
  if (execution.verdict === 'failed') {
    return { label: 'Failed', variant: 'destructive' } as const;
  }
  if (execution.verdict === 'incomplete') {
    return { label: 'Incomplete', variant: 'warning' } as const;
  }
  return {
    label: execution.status.charAt(0).toUpperCase() + execution.status.slice(1),
    variant: 'secondary',
  } as const;
};

const duration = (ms: number) => {
  const seconds = Math.round(ms / 1000);
  return seconds < 60
    ? `${String(seconds)}s`
    : `${String(Math.floor(seconds / 60))}m ${String(seconds % 60)}s`;
};

const started = (createdAt: string) =>
  new Date(createdAt).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

const ExecutionRow = ({ execution }: { execution: Execution }) => {
  const { label, variant } = outcome(execution);
  const passed =
    execution.trials_passed === null
      ? `${String(execution.trials_done)}/${String(execution.trials_total)} done`
      : `${String(execution.trials_passed)}/${String(execution.trials_total)} passed`;
  return (
    <li>
      {/* A plain link until the execution detail route (D8) exists to type a router Link against. */}
      <a
        className="hover:bg-muted flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg px-2 py-3 text-sm"
        href={`/executions/${execution.id}`}
      >
        <Badge variant={variant}>{label}</Badge>
        <span className="min-w-40 flex-1 truncate">
          {execution.evaluation_name}
          {execution.evaluation_version === null ? '' : ` ${execution.evaluation_version}`}
        </span>
        <span>{passed}</span>
        <span>{execution.agents.map((agent) => agent.kind).join(', ')}</span>
        {execution.duration_ms === null ? null : (
          <Badge variant="secondary">{duration(execution.duration_ms)}</Badge>
        )}
        <span className="text-muted-foreground text-xs">{started(execution.created_at)}</span>
      </a>
    </li>
  );
};

export const ExecutionsList = ({ executions }: { executions: Execution[] }) => {
  if (executions.length === 0) {
    return <p className="text-muted-foreground text-sm">No executions yet.</p>;
  }
  return (
    <div className="flex flex-col gap-4">
      {groupByDate(executions, new Date()).map((group) => (
        <section key={group.heading}>
          <h2 className="text-muted-foreground px-2 pb-1 text-xs">{group.heading}</h2>
          <ul className="flex flex-col gap-1">
            {group.items.map((execution) => (
              <ExecutionRow execution={execution} key={execution.id} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
};
