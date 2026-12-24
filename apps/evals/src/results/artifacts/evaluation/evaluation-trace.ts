import { type RuntimeValue } from '@malm/contracts';
import {
  type EvaluationTraceArtifact,
  evaluationArtifactSchemaVersion,
  evaluationTraceArtifactSchema,
} from '@malm/eval-contracts';
import type { HarborTrajectory } from '../../../evidence/harbor/schemas/trajectory.schema.ts';
import { isoDateTimeSchema } from '../../html/trace/render-trace.schema.ts';
import { createTraceValueRedactor } from '../../trace/redact-trace-value.ts';

const MAX_TRACE_STEPS = 200;
const MAX_STEP_ITEMS = 100;
const MAX_ITEM_CHARS = 16_000;
const MAX_TRACE_CHARS = 500_000;

type TraceContext = {
  generatedAt: string;
  evaluationId: string;
  executionId: string;
  trialId: string;
  attempt?: number;
  scenarioId: string;
  secrets?: string[];
  workingDirectory?: string;
  complete?: boolean;
};

type Step = HarborTrajectory['steps'][number];
type ToolCall = NonNullable<Step['tool_calls']>[number];
type Budget = { remaining: number; truncated: boolean; itemChars: number };

const contentOf = (safe: string, kind: 'markdown' | 'plain', budget: Budget) => {
  const limit = Math.min(budget.remaining, budget.itemChars);
  const visible = safe.slice(0, limit).toWellFormed();
  const wasTruncated = visible.length < safe.length;
  budget.remaining -= visible.length;
  budget.truncated ||= wasTruncated;
  return { kind, value: visible, truncated: wasTruncated } as const;
};

type StepRenderer = {
  budget: Budget;
  itemLimit: number;
  redact: (value: RuntimeValue) => string;
  content: (value: RuntimeValue, kind: 'markdown' | 'plain') => ReturnType<typeof contentOf>;
  callIds: Set<string>;
  responses: Map<string | null | undefined, NonNullable<Step['observation']>['results']>;
  renderedCalls: Set<string>;
};

const argumentFields = (args: ToolCall['arguments']) =>
  typeof args === 'object' && args !== null && !Array.isArray(args) ? args : {};

const callLabel = (call: ToolCall, redact: StepRenderer['redact']) => {
  const fields = argumentFields(call.arguments);
  const recordedLabel = [
    fields['cmd'],
    fields['command'],
    fields['input'],
    fields['description'],
  ].find((value) => typeof value === 'string' && value.trim());
  const label =
    redact(recordedLabel ?? call.function_name)
      .trim()
      .split('\n')[0] || call.function_name;
  return label.slice(0, 120).toWellFormed();
};

const renderCall = (call: ToolCall, renderer: StepRenderer) => {
  const outputs =
    !call.tool_call_id || renderer.renderedCalls.has(call.tool_call_id)
      ? []
      : (renderer.responses.get(call.tool_call_id) ?? []).slice(0, renderer.itemLimit);
  renderer.renderedCalls.add(call.tool_call_id);
  return {
    id: call.tool_call_id || null,
    name: call.function_name,
    label: callLabel(call, renderer.redact),
    input: renderer.content(call.arguments, 'plain'),
    outputs: outputs.map((output) => ({
      content: output.content === undefined ? null : renderer.content(output.content, 'plain'),
    })),
  };
};

const exceedsItemLimit = (step: Step, itemLimit: number) =>
  (step.tool_calls?.length ?? 0) > itemLimit || (step.observation?.results.length ?? 0) > itemLimit;

const renderOutputs = (step: Step, renderer: StepRenderer) =>
  (step.observation?.results ?? [])
    .slice(0, renderer.itemLimit)
    .filter((result) => !result.source_call_id || !renderer.callIds.has(result.source_call_id))
    .map((result) => ({
      call_id: result.source_call_id || null,
      content: result.content === undefined ? null : renderer.content(result.content, 'plain'),
    }));

const renderStep = (step: Step, renderer: StepRenderer) => {
  const { itemLimit, budget } = renderer;
  const calls = (step.tool_calls ?? []).slice(0, itemLimit);
  budget.truncated ||= exceedsItemLimit(step, itemLimit);
  return {
    step_id: step.step_id,
    ...(isoDateTimeSchema.safeParse(step.timestamp).success ? { timestamp: step.timestamp } : {}),
    source: step.source,
    message: step.message === undefined ? null : renderer.content(step.message, 'markdown'),
    tool_calls: calls.map((call) => renderCall(call, renderer)),
    outputs: renderOutputs(step, renderer),
  };
};

const createRenderer = (
  trajectory: HarborTrajectory,
  visibleSteps: Step[],
  context: TraceContext,
): StepRenderer => {
  const redact = createTraceValueRedactor(context.secrets ?? []);
  const itemLimit = context.complete ? Infinity : MAX_STEP_ITEMS;
  const budget: Budget = {
    remaining: context.complete ? Infinity : MAX_TRACE_CHARS,
    truncated: trajectory.steps.length > visibleSteps.length,
    itemChars: context.complete ? Infinity : MAX_ITEM_CHARS,
  };
  return {
    budget,
    itemLimit,
    redact,
    content: (value, kind) => contentOf(redact(value), kind, budget),
    callIds: new Set(
      visibleSteps.flatMap((step) =>
        (step.tool_calls ?? []).slice(0, itemLimit).map((call) => call.tool_call_id),
      ),
    ),
    responses: Map.groupBy(
      trajectory.steps.flatMap((step) => step.observation?.results ?? []),
      (result) => result.source_call_id,
    ),
    renderedCalls: new Set<string>(),
  };
};

export const toEvaluationTraceArtifact = (
  trajectory: HarborTrajectory,
  context: TraceContext,
): EvaluationTraceArtifact => {
  const stepLimit = context.complete ? trajectory.steps.length : MAX_TRACE_STEPS;
  const visibleSteps = trajectory.steps.slice(0, stepLimit);
  const renderer = createRenderer(trajectory, visibleSteps, context);
  const { budget } = renderer;
  const steps = [];

  for (const step of visibleSteps) {
    if (budget.remaining <= 0) {
      budget.truncated = true;
      break;
    }
    steps.push(renderStep(step, renderer));
  }

  return evaluationTraceArtifactSchema.parse({
    schema_version: evaluationArtifactSchemaVersion,
    generated_at: context.generatedAt,
    evaluation_id: context.evaluationId,
    execution_id: context.executionId,
    trial_id: context.trialId,
    attempt: context.attempt ?? 1,
    scenario_id: context.scenarioId,
    environment: context.workingDirectory ? { working_directory: context.workingDirectory } : null,
    steps,
    truncated: budget.truncated,
  });
};
