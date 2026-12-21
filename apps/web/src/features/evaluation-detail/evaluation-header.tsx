import {
  BrandAsset,
  claudeColorAsset,
  codexColorAsset,
  opencodeAsset,
} from '@malmhq/design-system';
import type { BrandAssetData } from '@malmhq/design-system';
import { Clock, Terminal, TreeStructure } from '@phosphor-icons/react';

import { ExecutionStatus } from '#/components/executions/execution-status';
import type { ExecutionListItem } from '#/components/executions/execution-status';
import { HeaderChip, PageHeader } from '#/components/page-header';
import type { Evaluation } from '#/features/evaluation-detail/evaluation-data';
import { formatDate } from '#/lib/format';

const agents: Record<string, { name: string; asset: BrandAssetData }> = {
  claude: { name: 'Claude Code', asset: claudeColorAsset },
  codex: { name: 'Codex', asset: codexColorAsset },
  opencode: { name: 'OpenCode', asset: opencodeAsset },
};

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

const AgentIcons = ({ evaluation }: { evaluation: Evaluation }) =>
  agentKinds(evaluation).map((kind) => {
    const agent = agents[kind];
    return agent === undefined ? null : (
      <BrandAsset asset={agent.asset} className="size-3.5" decorative key={kind} />
    );
  });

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
    status={lastExecution === null ? null : <ExecutionStatus item={lastExecution} />}
    title={evaluation.name}
  >
    <HeaderChip icon={<AgentIcons evaluation={evaluation} />}>
      {agentKinds(evaluation)
        .map((kind) => agents[kind]?.name ?? kind)
        .join(', ')}
    </HeaderChip>
    <HeaderChip icon={<Terminal />}>{interfaceLabel(evaluation)}</HeaderChip>
    <HeaderChip icon={<TreeStructure />}>{evaluation.config.scenarios.length} scenarios</HeaderChip>
    {lastExecution === null ? null : (
      <HeaderChip icon={<Clock />}>Last executed {formatDate(lastExecution.created_at)}</HeaderChip>
    )}
  </PageHeader>
);
