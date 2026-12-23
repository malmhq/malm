import { useQuery } from '@tanstack/react-query';
import { useRouteContext } from '@tanstack/react-router';
import { ChatTextIcon, TreeStructureIcon, XIcon } from '@phosphor-icons/react';
import { useMemo } from 'react';

import { AgentIcons } from '#/components/agent-icons';
import { ErrorScreen } from '#/components/error-screen';
import { PageLoading } from '#/components/page-container';
import type { Check } from '#/features/trial-detail/trial-data';
import type { components } from '#/lib/api-schema.gen';

import type { Entry } from '#/features/trial-trace/trace-steps';
import { Steps } from '#/features/trial-trace/trace-steps';

type Trace = components['schemas']['executionTraceResponse'];
type Step = Trace['steps'][number];
type Text = NonNullable<Step['message']>;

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

const entriesOf = (steps: Step[], kinds: string[]): Entry[] =>
  steps.flatMap((step) => {
    const time = step.timestamp === undefined ? undefined : clock(step.timestamp);
    const message: Entry[] =
      step.message === null
        ? []
        : [
            {
              key: `${step.step_id}-message`,
              stepId: step.step_id,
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
        stepId: step.step_id,
        isCall: true,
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

const checkKey = (kind: Check['kind'], id: string) => `check-${kind}-${id}`;

const expectationKey = (id: string | undefined) =>
  id === undefined ? undefined : checkKey('expectation', id);

const checkEntry = ({ id, kind, explanation }: Check, time?: string): Entry => ({
  key: checkKey(kind, id),
  time,
  failed: true,
  icon: <XIcon aria-hidden className="size-4 text-status-failure" />,
  title: (
    <span className="text-status-failure">
      {kind === 'requirement' ? 'Requirement' : 'Expectation'} failed: {id}
    </span>
  ),
  ...(explanation === null || explanation === ''
    ? {}
    : {
        body: {
          kind: 'plain',
          value: kind === 'expectation' ? `Independent reviewer: ${explanation}` : explanation,
          truncated: false,
        },
      }),
});

/** Each failed check goes after the step the server links it to, else at the end without a time. */
const withFailedChecks = (entries: Entry[], checks: Check[]) => {
  const result = [...entries];
  for (const check of checks.filter(({ verdict }) => verdict === 'failed')) {
    const stepId = check.details?.trace_step_id;
    const last =
      stepId === undefined ? -1 : result.findLastIndex((entry) => entry.stepId === stepId);
    if (last === -1) {
      result.push(checkEntry(check));
    } else {
      result.splice(last + 1, 0, { ...checkEntry(check, result[last]?.time), stepId });
    }
  }
  return result;
};

const useEntries = (steps: Step[] | undefined, agent: string, checks: Check[]) =>
  useMemo(() => withFailedChecks(entriesOf(steps ?? [], [agent]), checks), [steps, agent, checks]);

export const TrialTrace = ({
  organizationId,
  executionId,
  trialId,
  agent,
  trialNumber,
  checks,
  selectedStep,
  selectedCheck,
}: {
  organizationId: string;
  executionId: string;
  trialId: string;
  agent: string;
  trialNumber: number;
  checks: Check[];
  selectedStep: number | undefined;
  selectedCheck: string | undefined;
}) => {
  const { api } = useRouteContext({ from: '/_authenticated' });
  const trace = useQuery(
    api.queryOptions('get', '/v1/orgs/{orgId}/executions/{executionId}/traces/{trialId}', {
      params: { path: { orgId: organizationId, executionId, trialId } },
    }),
  );

  const entries = useEntries(trace.data?.steps, agent, checks);

  if (trace.isPending) {
    return <PageLoading />;
  }
  if (trace.isError) {
    return (
      <ErrorScreen
        error={trace.error}
        line={`The trace for trial ${String(trialNumber)} is saved but couldn't be shown.`}
        retry={trace.refetch}
        part="Trace"
      />
    );
  }
  return (
    <Steps
      key={`${trialId}-${String(selectedStep)}-${String(selectedCheck)}`}
      entries={entries}
      selectedStep={selectedStep}
      selectedKey={expectationKey(selectedCheck)}
    />
  );
};
