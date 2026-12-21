import { StatusMark } from '@malmhq/design-system';
import type { AggregateStatus } from '@malmhq/design-system';
import { Clock, Terminal, TreeStructure } from '@phosphor-icons/react';

import { HeaderChip, PageHeader } from '#/components/page-header';
import type { Evaluation } from '#/features/evaluation-detail/evaluation-data';
import type { components } from '#/lib/api-schema.gen';

type Execution = components['schemas']['executionList']['items'][number];

const agentNames: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
};

const verdictStatus: Record<NonNullable<Execution['verdict']>, AggregateStatus> = {
  passed: 'passed',
  failed: 'failed',
  incomplete: 'mixed',
};

const timeFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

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

export const EvaluationHeader = ({
  evaluation,
  lastExecution,
}: {
  evaluation: Evaluation;
  lastExecution: Execution | null;
}) => {
  const agents = [
    ...new Set(evaluation.config.agents.trials.map(({ kind }) => agentNames[kind] ?? kind)),
  ];
  return (
    // A plain back link: the evaluations list route (D5) is not on this branch yet.
    <PageHeader
      backHref="/evaluations"
      backLabel="Evaluations"
      status={
        lastExecution === null ? null : (
          <StatusMark
            label={lastExecution.status}
            status={
              lastExecution.verdict === null ? 'unavailable' : verdictStatus[lastExecution.verdict]
            }
          />
        )
      }
      title={evaluation.name}
    >
      <HeaderChip>{agents.join(', ')}</HeaderChip>
      <HeaderChip icon={<Terminal />}>{interfaceLabel(evaluation)}</HeaderChip>
      <HeaderChip icon={<TreeStructure />}>
        {evaluation.config.scenarios.length} scenarios
      </HeaderChip>
      {lastExecution === null ? null : (
        <HeaderChip icon={<Clock />}>
          Last executed {timeFormat.format(new Date(lastExecution.created_at))}
        </HeaderChip>
      )}
    </PageHeader>
  );
};
