import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parseJson } from '@malm/contracts';
import { isMcpInterface, type EvalInterface } from '@malm/eval-contracts';
import { readArtifact } from '../../evidence/utils/read-evidence-file.ts';
import { openCodeToolEventSchema } from './tool-event.schema.ts';
import { openCodeEnvelopeSchema, openCodeShellArgumentsSchema } from './call-observation.schema.ts';
import {
  emptyCallObservations,
  parseRecordedOutput,
  timestampOf,
  type CallObservations,
  type TaskTrajectory,
} from '../shared/call-observation-helpers.ts';

type Step = TaskTrajectory['data']['steps'][number];
type ToolCall = NonNullable<Step['tool_calls']>[number];
type ToolEvent = ReturnType<typeof openCodeToolEventSchema.parse>;
type EventMatch = { event: ToolEvent; line: number };

interface ReadContext {
  target: EvalInterface;
  pluginServers: string[];
  observations: CallObservations;
  path: string;
  events: Map<string, EventMatch[]>;
  calls: Array<{ step: Step; call: ToolCall }>;
}

interface CallRecord {
  call: ToolCall;
  conflicting: boolean;
  event: ToolEvent | undefined;
  common: {
    id: string;
    arguments: ToolCall['arguments'];
    timestamp?: string;
    evidence: Array<Step['reference'] | { path: string; line: number }>;
  };
  output: ReturnType<typeof parseRecordedOutput>;
}

// Built-in OpenCode tools; any other tool call on a plugin target is a plugin-native tool.
const builtInTools = new Set([
  'bash',
  'read',
  'write',
  'edit',
  'patch',
  'apply_patch',
  'glob',
  'grep',
  'list',
  'webfetch',
  'websearch',
  'codesearch',
  'task',
  'skill',
  'question',
  'todowrite',
  'todoread',
  'plan_enter',
  'plan_exit',
]);

/** Parse one native stream line into a completed tool event, noting lines that cannot be used. */
const parseToolLine = (line: string, location: string, limitations: string[]): ToolEvent | null => {
  let value;
  try {
    value = parseJson(line);
  } catch {
    limitations.push(`${location} is not a complete JSON event.`);
    return null;
  }
  const envelope = openCodeEnvelopeSchema.safeParse(value);
  if (!envelope.success || envelope.data.type !== 'tool_use') {
    return null;
  }
  const parsed = openCodeToolEventSchema.safeParse(value);
  if (!parsed.success) {
    limitations.push(
      `${location} contains an unsupported OpenCode tool event; no result was inferred.`,
    );
    return null;
  }
  return ['completed', 'error'].includes(parsed.data.part.state.status) ? parsed.data : null;
};

const readEvents = (
  stream: string,
  path: string,
  limitations: string[],
): Map<string, EventMatch[]> => {
  const events = new Map<string, EventMatch[]>();
  for (const [index, line] of stream.split('\n').entries()) {
    if (!line.trim()) {
      continue;
    }
    const event = parseToolLine(line, `${path}:${String(index + 1)}`, limitations);
    if (event) {
      const matches = events.get(event.part.callID) ?? [];
      matches.push({ event, line: index + 1 });
      events.set(event.part.callID, matches);
    }
  }
  return events;
};

const isConflicting = (context: ReadContext, call: ToolCall, matches: EventMatch[]): boolean =>
  matches.length > 1 ||
  matches.some(
    ({ event }) =>
      event.part.tool !== call.function_name ||
      !isDeepStrictEqual(event.part.state.input, call.arguments),
  ) ||
  context.calls.filter((entry) => entry.call.tool_call_id === call.tool_call_id).length > 1;

const callEvidence = (
  context: ReadContext,
  call: ToolCall,
  matches: EventMatch[],
): CallRecord['common']['evidence'] => [
  ...context.calls
    .filter((entry) => entry.call.tool_call_id === call.tool_call_id)
    .map((entry) => entry.step.reference),
  ...matches.map(({ line }) => ({ path: context.path, line })),
];

const recordedOutput = (event: ToolEvent | undefined) =>
  parseRecordedOutput(event?.part.state.metadata?.truncated ? undefined : event?.part.state.output);

const describeCall = (context: ReadContext, step: Step, call: ToolCall): CallRecord => {
  const matches = context.events.get(call.tool_call_id) ?? [];
  const conflicting = isConflicting(context, call, matches);
  const event = !conflicting && matches.length === 1 ? matches[0]?.event : undefined;
  return {
    call,
    conflicting,
    event,
    common: {
      id: call.tool_call_id,
      arguments: call.arguments,
      ...timestampOf(step),
      evidence: callEvidence(context, call, matches),
    },
    output: recordedOutput(event),
  };
};

const shellLimitations = (conflicting: boolean, event: ToolEvent | undefined): string[] => {
  if (conflicting) {
    return ['Conflicting tool-call records; individual results were not selected.'];
  }
  return event ? [] : ['No supported terminal native result was found for this task call.'];
};

const pushShell = (context: ReadContext, record: CallRecord): void => {
  const { call, conflicting, event, common, output } = record;
  const args = openCodeShellArgumentsSchema.safeParse(call.arguments);
  const state = event ? 'completed' : 'unknown';
  context.observations.shell.push({
    ...common,
    ...output,
    command: args.success && !conflicting ? args.data.command : null,
    state: conflicting ? 'conflicting' : state,
    exit_code: event?.part.state.metadata?.exit ?? null,
    interpretation: 'pending',
    limitations: shellLimitations(conflicting, event),
  });
};

const mcpServerFor = (context: ReadContext, functionName: string): string | undefined => {
  const { target, pluginServers } = context;
  if (isMcpInterface(target)) {
    return target.server_name;
  }
  if (target.kind !== 'plugin') {
    return undefined;
  }
  return [...pluginServers]
    .sort((a, b) => b.length - a.length)
    .find((name) => functionName.startsWith(`${name}_`));
};

const completed = (event: ToolEvent | undefined): boolean | null =>
  event ? event.part.state.status === 'completed' : null;

const pushMcp = (context: ReadContext, record: CallRecord, server: string): void => {
  context.observations.mcp.push({
    ...record.common,
    ...record.output,
    server,
    tool: record.call.function_name.slice(server.length + 1),
    // OpenCode 1.18.30 mcp/catalog.ts throws on MCP isError; its completed
    // event therefore means a normal tool result, not verified business success.
    success: completed(record.event),
  });
};

const pushNativeTool = (context: ReadContext, record: CallRecord): void => {
  context.observations.native_tools ??= [];
  context.observations.native_tools.push({
    ...record.common,
    ...record.output,
    tool: record.call.function_name,
    success: completed(record.event),
  });
};

const readCall = (context: ReadContext, step: Step, call: ToolCall): void => {
  const record = describeCall(context, step, call);
  if (call.function_name === 'bash') {
    pushShell(context, record);
  }
  const server = mcpServerFor(context, call.function_name);
  if (server && call.function_name.startsWith(`${server}_`)) {
    pushMcp(context, record, server);
  }
  if (context.target.kind === 'plugin' && !server && !builtInTools.has(call.function_name)) {
    pushNativeTool(context, record);
  }
  if (record.conflicting) {
    context.observations.limitations.push(
      `Tool call ${call.tool_call_id} has conflicting records; other calls remain usable.`,
    );
  }
};

const streamEvents = (
  native: Awaited<ReturnType<typeof readArtifact>>,
  path: string,
  limitations: string[],
): Map<string, EventMatch[]> => {
  if (native.status !== 'available') {
    limitations.push(
      `OpenCode tool stream is ${native.reason}. Task submissions remain available from the runtime.`,
    );
    return new Map();
  }
  return readEvents(native.data.toString('utf8'), path, limitations);
};

const noteUnassociated = (context: ReadContext, seen: Set<string>): void => {
  for (const id of context.events.keys()) {
    if (!seen.has(id)) {
      context.observations.limitations.push(
        `Native tool call ${id} could not be associated with the task trajectory and was excluded from task grading (${context.path}).`,
      );
    }
  }
};

/** Anchor every task call to Harbor, then supplement it with native results when available. */
export const readOpenCodeCallObservations = async (options: {
  directory: string;
  target: EvalInterface;
  source: TaskTrajectory;
  pluginServers?: string[];
}) => {
  const { directory, target, source, pluginServers = [] } = options;
  const observations = emptyCallObservations();
  const path = join(dirname(source.path), 'opencode.txt');
  const native = await readArtifact(directory, path);
  const events = streamEvents(native, path, observations.limitations);
  const calls = source.data.steps.flatMap((step) =>
    (step.tool_calls ?? []).map((call) => ({ step, call })),
  );
  const context: ReadContext = { target, pluginServers, observations, path, events, calls };
  const seen = new Set<string>();
  for (const { step, call } of calls) {
    if (!seen.has(call.tool_call_id)) {
      seen.add(call.tool_call_id);
      readCall(context, step, call);
    }
  }
  noteUnassociated(context, seen);
  if (target.kind === 'plugin') {
    observations.native_tools ??= [];
    observations.call_coverage =
      native.status === 'available' && observations.limitations.length === 1
        ? 'complete'
        : 'partial';
  }
  return observations;
};
