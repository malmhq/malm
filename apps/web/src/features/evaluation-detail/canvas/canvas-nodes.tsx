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
import { ConditionValue, isLongValue } from '#/features/evaluation-detail/canvas/long-value';
import type { RequirementNode } from '#/features/evaluation-detail/canvas/scenario-nodes';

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
  <div
    className={`flex flex-col items-start gap-2 rounded-md bg-background p-4 ${className}`}
    data-popover-anchor
  >
    <div className="flex w-full items-center gap-2 text-sm leading-5 font-medium">
      <span className="flex text-muted-foreground">{icon}</span>
      <span className="min-w-0 flex-1 truncate" title={title}>
        {title}
      </span>
      {step === undefined ? null : (
        <span className="flex size-5 items-center justify-center rounded-full bg-muted-subtle text-xs leading-4">
          {step}
        </span>
      )}
    </div>
    {children}
  </div>
);

const kindIcons: Record<string, ReactNode> = {
  'CLI call': <TerminalIcon className="size-5" />,
  File: <FileTextIcon className="size-5" />,
  'MCP tool': <TreeStructureIcon className="size-5" />,
  'Tool call': <TreeStructureIcon className="size-5" />,
  'Docs page': <FileTextIcon className="size-5" />,
  Sequence: <ListIcon className="size-4" />,
  'Call limit': <LightningIcon className="size-4" />,
};

const Tags = ({ icon, kind, tag }: { icon: ReactNode; kind: string; tag?: string | undefined }) => (
  <div className="flex items-center gap-2">
    <span className="flex items-center gap-1 rounded-md bg-muted py-0.5 pr-2 pl-1.5 text-xs leading-4 font-medium">
      {icon}
      {kind}
    </span>
    {tag === undefined ? null : (
      <span className="text-xs leading-4 text-muted-foreground">{tag}</span>
    )}
  </div>
);

export const PromptNode = ({ prompt }: { prompt: string }) => (
  <Node className="w-68" icon={<ChatTextIcon className="size-5" />} title="Prompt">
    <p className="w-full text-sm leading-5 wrap-break-word whitespace-pre-wrap">{prompt}</p>
  </Node>
);

export const RequirementCard = ({ node }: { node: RequirementNode }) => (
  <Node
    className={node.scope === 'run' ? 'w-68' : 'w-72'}
    icon={kindIcons[node.tag] ?? <FileTextIcon className="size-5" />}
    step={node.step}
    title={node.id}
  >
    <Tags icon={<BracketsCurlyIcon className="size-3.5" />} kind="Requirement" tag={node.tag} />
    {node.description === undefined ? null : (
      <p className="w-full text-xs leading-4 text-muted-foreground">{node.description}</p>
    )}
    {node.subtitle === undefined ? null : (
      <p className="w-full font-mono text-sm leading-5 wrap-break-word">{node.subtitle}</p>
    )}
    {node.conditions.length === 0 ? null : (
      <div className="flex w-full flex-col items-start gap-1">
        {node.conditions.map((condition) => (
          <div
            className={`flex max-w-full min-w-0 items-center gap-1 rounded-sm bg-muted py-0.75 pr-0.75 pl-1.5 text-xs leading-4 text-muted-foreground ${isLongValue(condition.value) ? 'w-full' : ''}`}
            key={`${condition.key}\u0000${condition.operator}\u0000${condition.value}`}
          >
            <span className="font-mono whitespace-nowrap" title={condition.key}>
              {condition.key}
            </span>
            <span className="shrink-0 whitespace-nowrap">{condition.operator}</span>
            <ConditionValue
              name={condition.key}
              operator={condition.operator}
              value={condition.value}
            />
          </div>
        ))}
      </div>
    )}
  </Node>
);

export const ExpectationsNode = ({ scenario }: { scenario: Scenario }) => (
  <Node className="w-80" icon={<SparkleIcon className="size-4" />} title="Expectations">
    <Tags icon={<SparkleIcon className="size-3.5" />} kind="Expectation" />
    {scenario.expectations?.map((expectation) => (
      <div className="flex w-full flex-col gap-2" key={expectation.id}>
        <span className="text-xs leading-4 text-muted-foreground">{expectation.id}</span>
        <span className="text-sm leading-5">{expectation.text}</span>
      </div>
    ))}
  </Node>
);
