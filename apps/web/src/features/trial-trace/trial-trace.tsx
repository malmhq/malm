import {
  Button,
  CodeBlock,
  MarkdownRenderer,
  Timeline,
  TimelineEntry,
} from '@malmhq/design-system';
import { useQuery } from '@tanstack/react-query';
import { useRouteContext } from '@tanstack/react-router';
import {
  ArrowClockwiseIcon,
  CaretDownIcon,
  CaretUpIcon,
  ChatTextIcon,
  RobotIcon,
  TreeStructureIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react';
import { useCallback, useMemo, useState } from 'react';

import { PageLoading } from '#/components/page-container';
import { errorMessage } from '#/lib/error-message';
import type { components } from '#/lib/api-schema.gen';
import { formatTime } from '#/lib/format';

type Trace = components['schemas']['executionTraceResponse'];
type Step = Trace['steps'][number];
type Text = NonNullable<Step['message']>;

const sourceLabels: Record<string, string> = { user: 'User prompt', agent: 'Agent' };

const TextBlock = ({ text }: { text: Text }) => (
  <>
    {text.kind === 'markdown' ? (
      <MarkdownRenderer size="sm">{text.value}</MarkdownRenderer>
    ) : (
      <CodeBlock code={text.value} language="text" appearance="surface" />
    )}
    {text.truncated ? <p className="text-muted-foreground text-xs">Truncated</p> : null}
  </>
);

const timestamp = (step: Step) =>
  step.timestamp === undefined ? {} : { timestamp: formatTime(step.timestamp) };

const ToolCallEntry = ({ call, step }: { call: Step['tool_calls'][number]; step: Step }) => {
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => {
    setOpen((value) => !value);
  }, []);
  // One block per call: output values can repeat, so they have no stable key of their own.
  const response = useMemo<Text | undefined>(() => {
    const contents = call.outputs.flatMap((output) =>
      output.content === null ? [] : [output.content],
    );
    return (
      contents[0] && {
        kind: contents[0].kind,
        value: contents.map((content) => content.value).join('\n\n'),
        truncated: contents.some((content) => content.truncated),
      }
    );
  }, [call.outputs]);
  return (
    <TimelineEntry
      label={call.label}
      icon={<TreeStructureIcon aria-hidden className="text-muted-foreground size-4" />}
      {...timestamp(step)}
    >
      <div className="flex flex-col items-start gap-2">
        <TextBlock text={call.input} />
        {response === undefined ? null : (
          <Button variant="ghost" size="sm" onClick={toggle} aria-expanded={open}>
            {open ? 'Hide response' : 'Show response'}
            {open ? <CaretUpIcon aria-hidden /> : <CaretDownIcon aria-hidden />}
          </Button>
        )}
        {open && response !== undefined ? <TextBlock text={response} /> : null}
      </div>
    </TimelineEntry>
  );
};

const StepEntries = ({ step }: { step: Step }) => (
  <>
    {step.message === null ? null : (
      <TimelineEntry
        label={sourceLabels[step.source] ?? step.source}
        icon={
          step.source === 'user' ? (
            <ChatTextIcon aria-hidden className="text-muted-foreground size-4" />
          ) : (
            <RobotIcon aria-hidden className="text-muted-foreground size-4" />
          )
        }
        {...timestamp(step)}
      >
        <TextBlock text={step.message} />
      </TimelineEntry>
    )}
    {step.tool_calls.map((call) => (
      <ToolCallEntry key={`${step.step_id}-${call.id ?? call.name}`} call={call} step={step} />
    ))}
  </>
);

export const TrialTrace = ({
  organizationId,
  executionId,
  trialId,
}: {
  organizationId: string;
  executionId: string;
  trialId: string;
}) => {
  const { api } = useRouteContext({ from: '/_authenticated' });
  const trace = useQuery(
    api.queryOptions('get', '/v1/orgs/{orgId}/executions/{executionId}/traces/{trialId}', {
      params: { path: { orgId: organizationId, executionId, trialId } },
    }),
  );

  const { refetch } = trace;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);

  if (trace.isPending) {
    return <PageLoading />;
  }
  if (trace.isError) {
    return (
      <div className="flex flex-col items-center gap-3 py-8 text-center">
        <WarningCircleIcon aria-hidden className="text-muted-foreground size-6" />
        <p className="text-sm font-medium">Trace didn&apos;t load</p>
        <p className="text-muted-foreground text-sm">{errorMessage(trace.error)}</p>
        <Button variant="secondary" size="sm" onClick={retry}>
          <ArrowClockwiseIcon aria-hidden />
          Try again
        </Button>
      </div>
    );
  }
  return (
    <Timeline label="Trace" entriesLabel="Steps">
      {trace.data.steps.map((step) => (
        <StepEntries key={step.step_id} step={step} />
      ))}
    </Timeline>
  );
};
