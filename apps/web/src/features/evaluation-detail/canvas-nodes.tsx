import {
  BracketsCurlyIcon,
  ChatTextIcon,
  FileTextIcon,
  LightningIcon,
  ListIcon,
  SparkleIcon,
  TerminalIcon,
  TreeStructureIcon,
} from '@phosphor-icons/react';
import type { ReactNode } from 'react';

import type { Scenario } from '#/features/evaluation-detail/evaluation-data';
import { ConditionValue } from '#/features/evaluation-detail/long-value';
import type { RequirementNode } from '#/features/evaluation-detail/scenario-nodes';

const Node = ({
  icon,
  title,
  step,
  className,
  children,
}: {
  icon: ReactNode;
  title: string;
  step?: number | undefined;
  className: string;
  children: ReactNode;
}) => (
  <div className={`bg-background flex flex-col gap-2 rounded-md p-4 ${className}`}>
    <div className="flex items-center gap-2 text-sm font-medium">
      <span className="text-muted-foreground">{icon}</span>
      <span className="min-w-0 flex-1 truncate" title={title}>
        {title}
      </span>
      {step === undefined ? null : (
        <span className="bg-muted-subtle flex size-5 items-center justify-center rounded-full text-xs">
          {step}
        </span>
      )}
    </div>
    {children}
  </div>
);

const kindIcons: Record<string, ReactNode> = {
  'CLI call': <TerminalIcon />,
  File: <FileTextIcon />,
  'MCP tool': <TreeStructureIcon />,
  'Tool call': <TreeStructureIcon />,
  Sequence: <ListIcon />,
  'Call limit': <LightningIcon />,
};

const Chip = ({ children }: { children: ReactNode }) => (
  <span className="bg-muted inline-flex items-center gap-1 rounded-md py-0.5 pr-2 pl-1.5 text-xs font-medium">
    <BracketsCurlyIcon className="size-3.5" />
    {children}
  </span>
);

export const PromptNode = ({ prompt }: { prompt: string }) => (
  <Node className="w-68" icon={<ChatTextIcon />} title="Prompt">
    <p className="text-sm whitespace-pre-wrap">{prompt}</p>
  </Node>
);

export const RequirementCard = ({ node }: { node: RequirementNode }) => (
  <Node
    className={node.scope === 'run' ? 'w-68' : 'w-72'}
    icon={kindIcons[node.tag] ?? <FileTextIcon />}
    step={node.step}
    title={node.id}
  >
    <div className="flex items-center gap-2">
      <Chip>Requirement</Chip>
      <span className="text-muted-foreground text-xs">{node.tag}</span>
    </div>
    {node.description === undefined ? null : (
      <p className="text-muted-foreground text-xs">{node.description}</p>
    )}
    {node.subtitle === undefined ? null : (
      <p className="truncate font-mono text-sm" title={node.subtitle}>
        {node.subtitle}
      </p>
    )}
    {node.conditions.map((condition) => (
      <div
        className="bg-muted text-muted-foreground flex w-fit max-w-full min-w-0 flex-wrap items-center gap-x-1 rounded-sm py-0.5 pr-0.5 pl-1.5 text-xs"
        key={`${condition.key}\u0000${condition.operator}\u0000${condition.value}`}
      >
        <span className="max-w-full truncate font-mono" title={condition.key}>
          {condition.key}
        </span>
        <span className="shrink-0">{condition.operator}</span>
        <ConditionValue
          name={condition.key}
          operator={condition.operator}
          value={condition.value}
        />
      </div>
    ))}
  </Node>
);

export const ExpectationsNode = ({ scenario }: { scenario: Scenario }) => (
  <Node className="w-80" icon={<SparkleIcon />} title="Expectations">
    {scenario.expectations?.map((expectation) => (
      <div className="flex flex-col" key={expectation.id}>
        <span className="text-muted-foreground font-mono text-xs">{expectation.id}</span>
        <span className="text-sm">{expectation.text}</span>
      </div>
    ))}
  </Node>
);
