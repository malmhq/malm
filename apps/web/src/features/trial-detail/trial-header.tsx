import { Badge, BrandAsset, claudeColorAsset, StatusMark } from '@malmhq/design-system';
import { ClockIcon, TerminalIcon } from '@phosphor-icons/react';
import { useMemo } from 'react';

import { agentName, AgentIcons } from '#/components/agent-icons';
import { resultMarks } from '#/components/executions/execution-status';
import { HeaderChip, PageHeader } from '#/components/page-header';
import { agentKey } from '#/features/execution-detail/grid';
import type { ExecutionConfig, ResultTrial } from '#/features/trial-detail/trial-data';
import { trialDuration } from '#/features/trial-detail/trial-data';
import { evaluationTitle, sourceVersion } from '#/lib/format';

const executionParams = (execution: string) => ({ execution });

const interfaceName = ({ interface: surface, company }: ExecutionConfig) => {
  if (surface.kind === 'cli') {
    return surface.command;
  }
  return surface.kind === 'plugin' ? company.product.name : surface.server_name;
};

const interfaceLabel = (config: ExecutionConfig) => {
  const version = sourceVersion(config);
  return version === undefined ? interfaceName(config) : `${interfaceName(config)} v${version}`;
};

// Model ids may carry their provider, as in "anthropic/claude-...".
const anthropicModel = /^(?:anthropic\/)?claude/u;

/** The model provider's mark. The design system has one for Anthropic models only. */
const modelMark = (model: string) =>
  anthropicModel.test(model) ? (
    <BrandAsset asset={claudeColorAsset} className="size-3.5" decorative size="compact" />
  ) : undefined;

export const TrialHeader = ({
  executionId,
  config,
  trial,
  trials,
}: {
  executionId: string;
  config: ExecutionConfig;
  trial: ResultTrial;
  trials: ResultTrial[];
}) => {
  const kinds = useMemo(() => [trial.coding_agent], [trial.coding_agent]);
  // The repetitions of this trial: same scenario, same agent.
  const repetitions = trials.filter(
    (other) => other.scenario_id === trial.scenario_id && agentKey(other) === agentKey(trial),
  );
  return (
    <PageHeader
      backTo="/executions/$execution"
      backParams={executionParams(executionId)}
      backLabel={evaluationTitle(config)}
      status={<StatusMark status={resultMarks[trial.result]} size={20} />}
      title={trial.scenario_id}
      badge={
        <Badge variant="secondary">
          {trial.grade_status === 'pending'
            ? 'Review pending'
            : `${String(repetitions.filter(({ result }) => result === 'passed').length)}/${String(repetitions.length)} trials passed`}
        </Badge>
      }
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <span className="flex items-center gap-2 text-sm font-medium">
          <AgentIcons decorative kinds={kinds} />
          {agentName(trial.coding_agent)}
          <HeaderChip icon={modelMark(trial.model)}>{trial.model}</HeaderChip>
        </span>
        <HeaderChip icon={<TerminalIcon />}>{interfaceLabel(config)}</HeaderChip>
      </div>
    </PageHeader>
  );
};

export const TrialMetrics = ({ trial }: { trial: ResultTrial }) => (
  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
    <div className="flex flex-col gap-2 rounded-md bg-muted-subtle px-4 py-3">
      <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
        <ClockIcon className="size-4" />
        Time
      </span>
      <span className="text-lg font-medium">{trialDuration(trial) ?? 'Not finished'}</span>
    </div>
  </div>
);
