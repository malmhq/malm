import { Badge, BrandAsset, claudeColorAsset } from '@malmhq/design-system';
import {
  ChatTextIcon,
  ClockIcon,
  CurrencyCircleDollarIcon,
  LightningIcon,
  TerminalIcon,
} from '@phosphor-icons/react';
import { useMemo } from 'react';
import type { ReactNode } from 'react';

import { agentName, AgentIcons } from '#/components/agent-icons';
import { StatusChip } from '#/components/executions/execution-status';
import { HeaderChip, PageHeader } from '#/components/page-header';
import { titleKind } from '#/features/trial-detail/overview';
import { cellOf } from '#/features/trial-detail/trial-data';
import type { Cells, ExecutionConfig, ResultTrial } from '#/features/trial-detail/trial-data';
import { evaluationTitle, formatDuration, sourceVersion } from '#/lib/format';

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
  cells,
}: {
  executionId: string;
  config: ExecutionConfig;
  trial: ResultTrial;
  cells: Cells;
}) => {
  const kinds = useMemo(() => [trial.coding_agent], [trial.coding_agent]);
  const cell = cellOf(trial, cells);
  return (
    <PageHeader
      backTo="/executions/$execution"
      backParams={executionParams(executionId)}
      backLabel={evaluationTitle(config)}
      status={<StatusChip kind={titleKind(trial, cells)} />}
      title={trial.scenario_id}
      badge={
        <Badge variant="secondary">
          {trial.grade_status === 'pending'
            ? 'Review pending'
            : `${String(cell?.trials_passed ?? 0)}/${String(cell?.trials_total ?? 0)} trials passed`}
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

const signedDelta = (delta: number, format: (value: number) => string) => {
  const amount = format(Math.abs(delta));
  if (amount === format(0)) {
    return '= median';
  }
  return `${delta > 0 ? '+' : '-'}${amount}`;
};

// Lower is better for all four metrics.
const deltaTint = (text: string) => {
  if (text === '= median') {
    return 'bg-muted text-foreground';
  }
  return text.startsWith('+')
    ? 'bg-status-failure/16 text-status-failure'
    : 'bg-status-success-icon/16 text-status-success-icon';
};

const Metric = ({
  icon,
  label,
  value,
  delta,
  format,
  unknown = 'unknown',
}: {
  icon: ReactNode;
  label: string;
  value: number | null;
  delta: number | null;
  format: (value: number) => string;
  unknown?: string;
}) => {
  const chip = value === null || delta === null ? null : signedDelta(delta, format);
  return (
    <div className="flex flex-col gap-2 rounded-md bg-muted-subtle px-4 py-3">
      <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
        {icon}
        {label}
      </span>
      <span className="flex items-center gap-2 text-lg font-medium whitespace-nowrap">
        {value === null ? unknown : format(value)}
        {/* Badge owns its colours and takes no tint. */}
        {chip === null ? null : (
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${deltaTint(chip)}`}>
            {chip}
          </span>
        )}
      </span>
    </div>
  );
};

const seconds = (ms: number) => formatDuration(ms) ?? '';
const actionCount = (value: number) => `${String(value)} ${value === 1 ? 'action' : 'actions'}`;
// Under a cent, two decimals would read as free.
const dollars = (value: number) =>
  value.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: value > 0 && value < 0.01 ? 4 : 2,
  });

export const TrialMetrics = ({ trial }: { trial: ResultTrial }) => {
  const { facts, median_deltas: deltas } = trial;
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <Metric
        icon={<ClockIcon className="size-4" />}
        label="Time"
        // The delta is worked out from the saved facts, so the value is theirs too.
        value={facts ? facts.duration_ms : trial.duration_ms}
        delta={deltas?.duration_ms ?? null}
        format={seconds}
        unknown={facts ? 'unknown' : 'Not finished'}
      />
      {/* Runs from before facts were saved show the time alone. */}
      {facts ? (
        <>
          <Metric
            icon={<CurrencyCircleDollarIcon className="size-4" />}
            label="Cost"
            value={facts.cost_usd}
            delta={deltas?.cost_usd ?? null}
            format={dollars}
          />
          <Metric
            icon={<ChatTextIcon className="size-4" />}
            label="Turns"
            value={facts.turns}
            delta={deltas?.turns ?? null}
            format={String}
          />
          <Metric
            icon={<LightningIcon className="size-4" />}
            label="Effort"
            value={facts.actions}
            delta={deltas?.actions ?? null}
            format={actionCount}
          />
        </>
      ) : null}
    </div>
  );
};
