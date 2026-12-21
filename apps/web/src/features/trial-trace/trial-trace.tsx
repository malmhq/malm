import {
  Button,
  CodeBlock,
  MarkdownRenderer,
  Skeleton,
  Timeline,
  TimelineEntry,
} from '@malmhq/design-system';
import { useRouteContext } from '@tanstack/react-router';
import { useCallback } from 'react';

import type { components } from '#/lib/api-schema.gen';

type Trace = components['schemas']['executionTraceResponse'];
type Step = Trace['steps'][number];
type Text = NonNullable<Step['message']>;

const sourceLabels: Record<string, string> = { user: 'User prompt', agent: 'Agent' };

const TextBlock = ({ text }: { text: Text }) => (
  <>
    {text.kind === 'markdown' ? (
      <MarkdownRenderer size="sm">{text.value}</MarkdownRenderer>
    ) : (
      <CodeBlock code={text.value} language="text" appearance="plain" />
    )}
    {text.truncated ? <p className="text-muted-foreground text-xs">Truncated</p> : null}
  </>
);

const timestamp = (step: Step) =>
  step.timestamp === undefined ? {} : { timestamp: new Date(step.timestamp).toLocaleTimeString() };

const StepEntry = ({ step }: { step: Step }) => (
  <TimelineEntry label={sourceLabels[step.source] ?? step.source} {...timestamp(step)}>
    <div className="flex flex-col gap-3">
      {step.message === null ? null : <TextBlock text={step.message} />}
      {step.tool_calls.map((call) => (
        <div key={call.id ?? call.input.value} className="flex flex-col gap-2">
          <p className="font-mono text-sm">{call.label}</p>
          <TextBlock text={call.input} />
          {call.outputs.map((output) =>
            output.content === null ? null : (
              <TextBlock key={output.content.value} text={output.content} />
            ),
          )}
        </div>
      ))}
    </div>
  </TimelineEntry>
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
  const trace = api.useQuery('get', '/v1/orgs/{orgId}/executions/{executionId}/traces/{trialId}', {
    params: { path: { orgId: organizationId, executionId, trialId } },
  });

  const { refetch } = trace;
  const retry = useCallback(() => refetch(), [refetch]);

  if (trace.isPending) {
    return <Skeleton className="h-48 w-full" />;
  }
  if (trace.isError) {
    return (
      <div className="flex flex-col items-center gap-3 py-8 text-center">
        <p className="font-medium text-sm">Trace didn&apos;t load</p>
        <p className="text-muted-foreground text-sm">
          The trace for this trial is saved but couldn&apos;t be shown.
        </p>
        <Button variant="secondary" size="sm" onClick={retry}>
          Try again
        </Button>
      </div>
    );
  }
  return (
    <Timeline label="Trace" entriesLabel="Steps">
      {trace.data.steps.map((step) => (
        <StepEntry key={step.step_id} step={step} />
      ))}
    </Timeline>
  );
};
