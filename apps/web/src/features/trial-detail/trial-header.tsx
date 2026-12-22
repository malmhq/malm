import { Badge, StatusMark } from '@malmhq/design-system';
import { TerminalIcon } from '@phosphor-icons/react';
import { useMemo } from 'react';

import { agentName, AgentIcons } from '#/components/agent-icons';
import { resultMarks } from '#/components/executions/execution-status';
import { HeaderChip, PageHeader } from '#/components/page-header';
import type { ExecutionConfig, ResultTrial } from '#/features/trial-detail/trial-data';

const leadingV = /^v/u;

const executionParams = (execution: string) => ({ execution });

const interfaceName = ({ interface: surface, company }: ExecutionConfig) => {
  if (surface.kind === 'cli') {
    return surface.command;
  }
  return surface.kind === 'plugin' ? company.product.name : surface.server_name;
};

const interfaceLabel = (config: ExecutionConfig) => {
  const { source } = config;
  const name = interfaceName(config);
  return source !== undefined && 'version' in source
    ? `${name} v${source.version.replace(leadingV, '')}`
    : name;
};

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
  return (
    <PageHeader
      backTo="/executions/$execution"
      backParams={executionParams(executionId)}
      backLabel={config.name}
      status={<StatusMark status={resultMarks[trial.result]} size={20} />}
      title={trial.scenario_id}
      badge={
        <Badge variant="secondary">
          {trial.grade_status === 'pending'
            ? 'Review pending'
            : `${String(trials.filter(({ result }) => result === 'passed').length)}/${String(trials.length)} trials passed`}
        </Badge>
      }
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <span className="flex items-center gap-2 text-sm font-medium">
          <AgentIcons decorative kinds={kinds} />
          {agentName(trial.coding_agent)}
          <HeaderChip icon={<AgentIcons decorative kinds={kinds} />}>{trial.model}</HeaderChip>
        </span>
        <HeaderChip icon={<TerminalIcon />}>{interfaceLabel(config)}</HeaderChip>
      </div>
    </PageHeader>
  );
};
