import { useQuery } from '@tanstack/react-query';
import { useRouteContext } from '@tanstack/react-router';
import { ChatTextIcon, TreeStructureIcon } from '@phosphor-icons/react';
import { useCallback, useMemo } from 'react';

import { AgentIcons } from '#/components/agent-icons';
import { PageLoading } from '#/components/page-container';
import type { components } from '#/lib/api-schema.gen';

import type { Entry } from '#/features/trial-trace/trace-steps';
import { Steps, TraceError } from '#/features/trial-trace/trace-steps';

type Trace = components['schemas']['executionTraceResponse'];
type Step = Trace['steps'][number];
type Text = NonNullable<Step['message']>;
type CodingAgent =
  components['schemas']['executionResultsResponse']['execution']['trials'][number]['coding_agent'];

const sourceLabels: Record<string, string> = {
  user: 'User prompt',
  agent: 'Agent',
};

const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB');

const toolResponse = (call: Step['tool_calls'][number]): Text | undefined => {
  const contents = call.outputs.flatMap((output) =>
    output.content === null ? [] : [output.content],
  );
  return (
    contents[0] && {
      kind: 'plain',
      value: contents.map((content) => content.value).join('\n\n'),
      truncated: contents.some((content) => content.truncated),
    }
  );
};

const entriesOf = (steps: Step[], kinds: CodingAgent[]): Entry[] =>
  steps.flatMap((step) => {
    const time = step.timestamp === undefined ? undefined : clock(step.timestamp);
    const message: Entry[] =
      step.message === null
        ? []
        : [
            {
              key: `${step.step_id}-message`,
              time,
              icon:
                step.source === 'user' ? (
                  <ChatTextIcon aria-hidden className="size-4" />
                ) : (
                  <AgentIcons decorative kinds={kinds} />
                ),
              title: sourceLabels[step.source] ?? step.source,
              body: step.message,
            },
          ];
    const calls = step.tool_calls.map((call): Entry => {
      const response = toolResponse(call);
      return {
        key: `${step.step_id}-${call.id ?? call.name}`,
        time,
        icon: <TreeStructureIcon aria-hidden className="size-4" />,
        title: <span className="font-mono">{call.label}</span>,
        ...(response === undefined
          ? {}
          : { response, summary: response.value.split('\n')[0] ?? '' }),
      };
    });
    return [...message, ...calls];
  });

export const TrialTrace = ({
  organizationId,
  executionId,
  trialId,
  codingAgent,
}: {
  organizationId: string;
  executionId: string;
  trialId: string;
  codingAgent: CodingAgent;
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

  const steps = trace.data?.steps;
  const entries = useMemo(() => entriesOf(steps ?? [], [codingAgent]), [steps, codingAgent]);

  if (trace.isPending) {
    return <PageLoading />;
  }
  if (trace.isError) {
    return <TraceError onRetry={retry} />;
  }
  return <Steps entries={entries} />;
};
