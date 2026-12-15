import { isMcpInterface, type EvalInterface } from '@malm/eval-contracts';
import { parseJson } from '@malm/contracts';
import type { GradingObservations } from '../../evidence/observations.schema.ts';
import type { readHarborTrajectory } from '../../evidence/harbor/read-harbor-evidence.ts';
import { dirname } from 'node:path';
import { trajectoryOrdering } from '../shared/read-call-ordering.ts';
import { readCodexToolEvents } from './read-native-tool-events.ts';
import {
  codexResponseTextSchema,
  codexShellArgumentsSchema,
} from './schemas/native-tool-event.schema.ts';
import {
  emptyCallObservations,
  parseRecordedOutput,
  timestampOf,
  type CallObservations,
} from '../shared/call-observation-helpers.ts';

type Source = Extract<Awaited<ReturnType<typeof readHarborTrajectory>>, { status: 'available' }>;
type Step = Source['data']['steps'][number];
type ToolCall = NonNullable<Step['tool_calls']>[number];
type ToolResult = NonNullable<NonNullable<Step['observation']>['results']>[number];
type Reference = Step['reference'];
type Response = ToolResult & { reference: Reference };
type NativeEvents = Awaited<ReturnType<typeof readCodexToolEvents>>;
type NativeEvent = NativeEvents['events'] extends Map<string, infer Event> ? Event : never;
type McpResult = NonNullable<Extract<NativeEvent['item'], { type: 'McpToolCall' }>['result']>;
type CommandExecution = Extract<NativeEvent['item'], { type: 'CommandExecution' }>;

interface ReadContext {
  observations: CallObservations;
  source: Source;
  native: NativeEvents;
  responses: Response[];
  allCalls: ToolCall[];
}

const parseOutput = (value: string) => {
  try {
    return { output: parseJson(value), json_valid: true };
  } catch {
    return { output: value, json_valid: false };
  }
};

const truncated = (text: string): boolean => /tokens truncated|output truncated/iu.test(text);

const terminal = (status: string): boolean => ['completed', 'failed'].includes(status);

/** The exec result Codex formats into Harbor's response text, when it is complete. */
const readExecResult = (response: Response | undefined) => {
  const text = codexResponseTextSchema.safeParse(response?.content);
  const result = text.success
    ? /^Chunk ID: [^\n]+\nWall time: [^\n]+\nProcess exited with code (-?\d+)\nOriginal token count: \d+\nOutput:\n([\s\S]*)$/u.exec(
        text.data,
      )
    : null;
  const complete = result !== null && !truncated(text.success ? text.data : '');
  return { result, complete };
};

const commandExecution = (nativeEvent: NativeEvent | undefined): CommandExecution | null =>
  nativeEvent?.item.type === 'CommandExecution' ? nativeEvent.item : null;

const shellOutput = (
  execution: CommandExecution | null,
  exec: ReturnType<typeof readExecResult>,
  nativeComplete: boolean,
) => {
  if (nativeComplete && execution) {
    return parseOutput(execution.stdout);
  }
  if (exec.complete && exec.result) {
    return parseOutput(exec.result[2] ?? '');
  }
  return { output: null, json_valid: null };
};

const shellState = (
  conflicting: boolean,
  execution: CommandExecution | null,
  result: RegExpExecArray | null,
) => {
  if (conflicting) {
    return 'conflicting' as const;
  }
  return (execution && terminal(execution.status)) || result
    ? ('completed' as const)
    : ('unknown' as const);
};

const shellLimitations = (
  conflicting: boolean,
  execution: CommandExecution | null,
  result: RegExpExecArray | null,
): string[] => {
  if (conflicting) {
    return ['Conflicting Codex tool-call IDs; no result was selected.'];
  }
  return !execution && !result ? ['No supported terminal shell result was found.'] : [];
};

interface CallRecord {
  call: ToolCall;
  conflicting: boolean;
  response: Response | undefined;
  nativeEvent: NativeEvent | undefined;
  common: {
    id: string;
    arguments: ToolCall['arguments'];
    timestamp?: string;
    evidence: CallObservations['shell'][number]['evidence'];
  };
}

const callerReferences = (source: Source, call: ToolCall): Reference[] =>
  source.data.steps
    .filter((entry) => entry.tool_calls?.some((tool) => tool.tool_call_id === call.tool_call_id))
    .map((entry) => entry.reference);

const hasDuplicateId = (context: ReadContext, call: ToolCall): boolean =>
  context.allCalls.filter((entry) => entry.tool_call_id === call.tool_call_id).length > 1;

const nativeReferences = (event: NativeEvent | undefined) => (event ? [event.reference] : []);

const onlyMatch = <T>(conflicting: boolean, matches: T[]): T | undefined =>
  !conflicting && matches.length === 1 ? matches[0] : undefined;

const describeCall = (context: ReadContext, step: Step, call: ToolCall): CallRecord => {
  const conflicting = hasDuplicateId(context, call);
  const matches = context.responses.filter((result) => result.source_call_id === call.tool_call_id);
  const response = onlyMatch(conflicting, matches);
  const nativeEvent = onlyMatch(
    conflicting,
    [...context.native.events.values()].filter((event) => event.item.id === call.tool_call_id),
  );
  return {
    call,
    conflicting,
    response,
    nativeEvent,
    common: {
      id: call.tool_call_id,
      arguments: call.arguments,
      ...timestampOf(step),
      evidence: [
        ...callerReferences(context.source, call),
        ...matches.map((entry) => entry.reference),
        ...nativeReferences(nativeEvent),
      ],
    },
  };
};

const isNativeComplete = (execution: CommandExecution | null): boolean =>
  execution !== null && terminal(execution.status) && !truncated(execution.stdout);

const pushShell = (context: ReadContext, record: CallRecord): void => {
  const { call, conflicting, response, nativeEvent, common } = record;
  const args = codexShellArgumentsSchema.safeParse(call.arguments);
  const exec = readExecResult(response);
  const execution = commandExecution(nativeEvent);
  const nativeComplete = isNativeComplete(execution);
  context.observations.shell.push({
    ...common,
    command: args.success && !conflicting ? args.data.cmd : null,
    state: shellState(conflicting, execution, exec.result),
    interpretation: 'pending',
    limitations: shellLimitations(conflicting, execution, exec.result),
    ...shellOutput(execution, exec, nativeComplete),
    output_complete: nativeComplete || exec.complete,
    exit_code: execution?.exit_code ?? (exec.result ? Number(exec.result[1]) : null),
  });
};

const readShellCalls = (context: ReadContext): void => {
  const seen = new Set<string>();
  for (const step of context.source.data.steps) {
    for (const call of step.tool_calls ?? []) {
      if (seen.has(call.tool_call_id)) {
        continue;
      }
      seen.add(call.tool_call_id);
      if (call.function_name === 'exec_command') {
        pushShell(context, describeCall(context, step, call));
      }
    }
  }
};

const nativeIdCounts = (native: NativeEvents): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const event of native.events.values()) {
    counts.set(event.item.id, (counts.get(event.item.id) ?? 0) + 1);
  }
  return counts;
};

const mcpOrdering = (
  event: NativeEvent,
  ordering: ReturnType<ReturnType<typeof trajectoryOrdering>>,
) => {
  const orderings = [...(ordering ? [ordering] : []), ...(event.ordering ? [event.ordering] : [])];
  return orderings.length ? { ordering: orderings } : {};
};

const nativeMcpText = (content: McpResult | null | undefined): string | undefined => {
  if (!content) {
    return undefined;
  }
  const text = content.content.filter((entry) => entry.type === 'text');
  return text.map((entry) => entry.text ?? '').join('\n\n');
};

const pushNativeMcp = (
  context: ReadContext,
  [id, event]: [string, NativeEvent],
  ordering: ReturnType<ReturnType<typeof trajectoryOrdering>>,
): void => {
  const item = event.item;
  if (item.type !== 'McpToolCall') {
    return;
  }
  const content = item.result;
  const textOutput = parseRecordedOutput(nativeMcpText(content));
  context.observations.mcp.push({
    id,
    ...mcpOrdering(event, ordering),
    arguments: item.arguments,
    timestamp: event.timestamp,
    evidence: [event.reference],
    ...textOutput,
    server: item.server,
    tool: item.tool,
    success: content && item.status === 'completed' ? !content.isError : null,
    ...(content?.structuredContent !== undefined
      ? { output: content.structuredContent, json_valid: true }
      : {}),
  });
};

const targetsServer = (target: EvalInterface, event: NativeEvent): boolean => {
  const item = event.item;
  if (item.type !== 'McpToolCall') {
    return false;
  }
  return !isMcpInterface(target) || item.server === target.server_name;
};

const readMcpCalls = (context: ReadContext, target: EvalInterface): void => {
  const { observations, native, source, allCalls } = context;
  const position = trajectoryOrdering(source);
  const counts = nativeIdCounts(native);
  // Native executions cover both direct calls and calls nested inside exec.
  // The native reader has already excluded turns outside the Harbor task.
  for (const [id, event] of native.events) {
    if (targetsServer(target, event)) {
      const ordering = counts.get(event.item.id) === 1 ? position(event.item.id) : undefined;
      pushNativeMcp(context, [id, event], ordering);
    }
  }
  const missing = allCalls.filter((call) => !native.anchoredCallIds.has(call.tool_call_id));
  if (missing.length) {
    observations.limitations.push(
      'Some task calls could not be anchored to native Codex history; MCP call coverage is incomplete.',
    );
  }
  observations.call_coverage =
    native.limitations.length === 0 && missing.length === 0 ? 'complete' : 'partial';
};

/** Supplement task calls with native Codex results without counting the same calls twice. */
export const readCodexCallObservations = async (options: {
  directory: string;
  path: string;
  target: EvalInterface;
  source: Source;
}): Promise<
  Pick<GradingObservations, 'shell' | 'cli' | 'mcp' | 'call_coverage' | 'limitations'>
> => {
  const { directory, path, target, source } = options;
  const observations = emptyCallObservations();
  const native = await readCodexToolEvents(
    directory,
    dirname(path),
    new Set(
      source.data.steps.flatMap((step) => (step.tool_calls ?? []).map((call) => call.tool_call_id)),
    ),
  );
  observations.limitations.push(...native.limitations);
  const responses = source.data.steps.flatMap((step) =>
    (step.observation?.results ?? []).map((result, index) => ({
      ...result,
      reference: {
        path,
        pointer: `${step.reference.pointer}/observation/results/${String(index)}`,
      },
    })),
  );
  const allCalls = source.data.steps.flatMap((step) => step.tool_calls ?? []);
  const context: ReadContext = { observations, source, native, responses, allCalls };
  readShellCalls(context);
  if (target.kind !== 'cli') {
    readMcpCalls(context, target);
  }
  return observations;
};
