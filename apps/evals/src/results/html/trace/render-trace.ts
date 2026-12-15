import { readHarborTrajectory } from '../../../evidence/harbor/read-harbor-evidence.ts';
import type { HarborTrajectory } from '../../../evidence/harbor/schemas/trajectory.schema.ts';
import { readEvidenceJson } from '../../../evidence/utils/read-evidence-file.ts';
import { resolvePublicRedactionSecrets } from '../../../credentials.ts';
import { escapeHtml as html, type ReportTrial } from '../state/html-format.ts';
import type { RuntimeValue } from '@malm/contracts';
import { renderMarkdown } from '../render-markdown.ts';
import { isoDateTimeSchema, savedEnvironmentSchema } from './render-trace.schema.ts';
import { createTraceValueRedactor } from '../../trace/redact-trace-value.ts';

const validTime = (value: string | undefined): string | null =>
  isoDateTimeSchema.safeParse(value).data ?? null;

const recordedDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});
const recordedTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  fractionalSecondDigits: 3,
  hourCycle: 'h23',
});

type TraceStep = HarborTrajectory['steps'][number];
type TraceCall = NonNullable<TraceStep['tool_calls']>[number];
type TraceResult = NonNullable<TraceStep['observation']>['results'][number];
type TraceContext = {
  redact: ReturnType<typeof createTraceValueRedactor>;
  text: (value: RuntimeValue, markdown?: boolean) => string;
  responses: Map<string | null | undefined, TraceResult[]>;
  renderedCalls: Set<string>;
  callIds: Set<string>;
  harnessLogo: string;
};

const createTextRenderer = (redact: ReturnType<typeof createTraceValueRedactor>) => {
  let remaining = 500000;
  const text = (value: RuntimeValue, markdown = false): string => {
    const safe = redact(value);
    const limit = Math.min(remaining, 16000);
    remaining -= Math.min(safe.length, limit);
    const content = safe.slice(0, limit) + (safe.length > limit ? '\n[Display truncated]' : '');
    return markdown ? renderMarkdown(content) : html(content);
  };
  return { text, exhausted: () => remaining <= 0 };
};

const renderResult = (result: TraceResult, ctx: TraceContext): string =>
  result.content === undefined
    ? '<p>Response body unavailable.</p>'
    : `<pre>${ctx.text(result.content)}</pre>`;

const callLabel = (call: TraceCall, ctx: TraceContext): string => {
  const args = call.arguments;
  const fields = typeof args === 'object' && args !== null && !Array.isArray(args) ? args : {};
  const recordedLabel = [
    fields['cmd'],
    fields['command'],
    fields['input'],
    fields['description'],
  ].find((value) => typeof value === 'string' && value.trim());
  return ctx.redact(recordedLabel ?? call.function_name).split('\n')[0] ?? '';
};

const renderCall = (call: TraceCall, ctx: TraceContext): string => {
  const label = callLabel(call, ctx);
  const outputs = ctx.renderedCalls.has(call.tool_call_id)
    ? []
    : (ctx.responses.get(call.tool_call_id) ?? []);
  ctx.renderedCalls.add(call.tool_call_id);
  return `<section class="trace-call"><h4>${html(label.slice(0, 120))}${label.length > 120 ? '…' : ''}</h4>
          <div class="trace-payload"><span>Input</span><pre>${ctx.text(call.arguments)}</pre>
          <span>Output</span>${
            outputs
              .slice(0, 100)
              .map((result) => renderResult(result, ctx))
              .join('') || `<p>${ctx.text(call.tool_call_id)}: response unavailable.</p>`
          }${outputs.length > 100 ? '<p>Additional results omitted by the display limit.</p>' : ''}</div></section>`;
};

const renderStepHeader = (step: TraceStep, ctx: TraceContext): string => {
  const timestamp = validTime(step.timestamp);
  const contextLabel = step.source === 'system' ? 'System instructions' : null;
  return `<header><strong>${step.source === 'agent' ? ctx.harnessLogo : ''}${contextLabel ?? ctx.text(step.source)}</strong>${timestamp ? ` <time datetime="${html(timestamp)}">${html(recordedTime.format(new Date(timestamp)))} UTC</time>` : ''}</header>`;
};

const renderStep = (step: TraceStep, ctx: TraceContext): string => {
  const calls = step.tool_calls ?? [];
  const results = step.observation?.results ?? [];
  return `<article class="trace-step${step.source === 'system' ? ' trace-context' : ''}">
      ${renderStepHeader(step, ctx)}
      ${step.message === undefined ? '' : `<div class="trace-message markdown">${ctx.text(step.message, true)}</div>`}
      ${calls
        .slice(0, 100)
        .map((call) => renderCall(call, ctx))
        .join('')}
      ${results
        .slice(0, 100)
        .filter((result) => !result.source_call_id || !ctx.callIds.has(result.source_call_id))
        .map(
          (result) =>
            `<section class="trace-result"><h4>Result for ${ctx.text(result.source_call_id ?? 'unidentified call')}</h4>${renderResult(result, ctx)}</section>`,
        )
        .join('')}
      ${calls.length > 100 || results.length > 100 ? '<p>Additional calls or results omitted by the display limit.</p>' : ''}
    </article>`;
};

const createTraceContext = (
  trajectory: HarborTrajectory,
  secrets: string[],
  harnessLogo: string,
) => {
  const redact = createTraceValueRedactor(secrets);
  const { text, exhausted } = createTextRenderer(redact);
  const visibleSteps = trajectory.steps.slice(0, 200);
  const ctx: TraceContext = {
    redact,
    text,
    responses: Map.groupBy(
      trajectory.steps.flatMap((step) => step.observation?.results ?? []),
      (result) => result.source_call_id,
    ),
    renderedCalls: new Set<string>(),
    callIds: new Set(
      visibleSteps.flatMap((step) =>
        (step.tool_calls ?? []).slice(0, 100).map((call) => call.tool_call_id),
      ),
    ),
    harnessLogo,
  };
  return { ctx, visibleSteps, exhausted };
};

const insertEnvironment = (steps: string[], visibleSteps: TraceStep[], directory: string) => {
  const firstInteraction = visibleSteps.findIndex((step) => step.source !== 'system');
  steps.splice(
    firstInteraction === -1 ? steps.length : firstInteraction,
    0,
    `<section class="trace-environment"><h4>Environment context</h4><dl><dt>Working directory</dt><dd>${directory}</dd></dl></section>`,
  );
};

const renderTraceShell = (
  trajectory: HarborTrajectory,
  steps: string[],
  omittedSteps: boolean,
): string => {
  const date = trajectory.steps.map((step) => validTime(step.timestamp)).find(Boolean);
  return `<section class="recorded-trace">${date ? `<header><p><span>${html(recordedDate.format(new Date(date)))}</span></p></header>` : ''}<div class="trace-viewport">
    ${trajectory.steps.some((step) => step.source === 'system') ? '' : '<section class="trace-step"><h4>System instructions</h4><p>Not retained in this trace.</p></section>'}
    ${steps.join('')}${omittedSteps ? '<p>Additional steps omitted by the display limit.</p>' : ''}
    </div></section>`;
};

export const renderRecordedTrace = (
  trajectory: HarborTrajectory,
  secrets: string[] = [],
  display: { harnessLogo?: string; workingDirectory?: string | undefined } = {},
): string => {
  const { ctx, visibleSteps, exhausted } = createTraceContext(
    trajectory,
    secrets,
    display.harnessLogo ?? '',
  );
  const steps: string[] = [];
  for (const step of visibleSteps) {
    if (exhausted()) {
      break;
    }
    steps.push(renderStep(step, ctx));
  }
  const omittedSteps = steps.length < trajectory.steps.length;
  if (display.workingDirectory) {
    insertEnvironment(steps, visibleSteps, ctx.text(display.workingDirectory));
  }
  return renderTraceShell(trajectory, steps, omittedSteps);
};

export const renderTrace = async (
  directory: string,
  entry: ReportTrial,
  options: {
    harnessLogo?: string;
    workingDirectory?: string | undefined;
    secrets?: string[] | undefined;
  } = {},
): Promise<string> => {
  const { secrets: suppliedSecrets } = options;
  const harbor = entry.evidence.harbor;
  const unavailable = (reason: string) =>
    `<section class="recorded-trace"><p>Trace unavailable: ${html(reason)}</p></section>`;
  if (!('task_history' in harbor)) {
    return unavailable(harbor.reason);
  }
  const [source, execution] = await Promise.all([
    readHarborTrajectory(directory, harbor.task_history.path, entry.trial.status === 'running'),
    readEvidenceJson(directory, 'execution.json', {
      schema: savedEnvironmentSchema,
      active: false,
    }),
  ]);
  if (source.status !== 'available') {
    return unavailable(`${source.status}: ${source.reason}`);
  }
  let secrets: string[];
  if (suppliedSecrets !== undefined) {
    secrets = suppliedSecrets;
  } else if (execution.status === 'available') {
    secrets = await resolvePublicRedactionSecrets(execution.data.config);
  } else {
    return unavailable(
      'Redaction metadata is unavailable, so the trace cannot be rendered without verified redaction values.',
    );
  }
  return renderRecordedTrace(source.data, secrets, options);
};
