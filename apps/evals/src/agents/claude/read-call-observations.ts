import type { z } from 'zod';
import { isMcpInterface, type EvalInterface } from '@malm/eval-contracts';
import { claudeToolResultSchema } from './tool-result.schema.ts';
import { readNativeToolResults } from './read-native-tool-results.ts';
import {
  claudeShellArgumentsSchema,
  claudeShellResultSchema,
  claudeTextContentSchema,
  type claudeResultBlockSchema,
} from './call-observation.schema.ts';
import {
  emptyCallObservations,
  parseRecordedOutput,
  type CallObservations,
  type TaskTrajectory,
} from '../shared/call-observation-helpers.ts';

type Step = TaskTrajectory['data']['steps'][number];
type ToolCall = NonNullable<Step['tool_calls']>[number];
type ToolResult = NonNullable<NonNullable<Step['observation']>['results']>[number];
type Reference = Step['reference'];
type Response = ToolResult & { reference: Reference };
type ResultMetadata = z.infer<typeof claudeToolResultSchema>;
type RawResult = NonNullable<
  NonNullable<ResultMetadata['tool_result_metadata']>['raw_tool_result']
>;
type NativeShell = z.infer<typeof claudeShellResultSchema>;
type NativeResult = Awaited<ReturnType<typeof readNativeToolResults>>[number];
type ResultBlock = z.infer<typeof claudeResultBlockSchema>;

interface ReadContext {
  target: EvalInterface;
  source: TaskTrajectory;
  observations: CallObservations;
  nativeResults: NativeResult[];
  responses: Response[];
  allCalls: ToolCall[];
}

interface CallRecord {
  call: ToolCall;
  conflicting: boolean;
  matches: Response[];
  response: Response | undefined;
  metadata: ResultMetadata | undefined;
  raw: RawResult | undefined;
  common: {
    id: string;
    arguments: ToolCall['arguments'];
    timestamp?: string;
    evidence: Reference[];
  };
}

const collectResponses = (source: TaskTrajectory): Response[] =>
  source.data.steps.flatMap((step) =>
    (step.observation?.results ?? []).map((result, index) => ({
      ...result,
      reference: {
        path: source.path,
        pointer: `${step.reference.pointer}/observation/results/${String(index)}`,
      },
    })),
  );

const shellState = (
  clash: boolean,
  native: NativeShell | undefined,
  response: Response | undefined,
) => {
  if (clash) {
    return 'conflicting' as const;
  }
  if (native?.interrupted) {
    return 'incomplete' as const;
  }
  return response ? ('completed' as const) : ('unknown' as const);
};

const shellLimitations = (clash: boolean, native: NativeShell | undefined): string[] => {
  if (clash) {
    return ['Conflicting Claude call/result records; no result was selected.'];
  }
  return native ? [] : ['Structured shell output is unavailable in the Claude result.'];
};

const failureExitCode = (raw: RawResult | undefined): number | null => {
  const failure =
    typeof raw?.content === 'string' ? /^Exit code: (\d+)\n/u.exec(raw.content) : null;
  return failure ? Number(failure[1]) : null;
};

const exitCodeFromContent = (
  raw: RawResult | undefined,
  metadata: ResultMetadata | undefined,
): number | null => {
  const failure = failureExitCode(raw);
  if (failure !== null) {
    return failure;
  }
  return (raw?.is_error ?? metadata?.tool_result_is_error) === false ? 0 : null;
};

const shellExitCode = (
  native: NativeShell | undefined,
  raw: RawResult | undefined,
  metadata: ResultMetadata | undefined,
): number | null => {
  const explicit = native?.exitCode ?? native?.exit_code;
  if (explicit !== undefined) {
    return explicit;
  }
  return native?.interrupted ? null : exitCodeFromContent(raw, metadata);
};

const mcpSuccess = (
  record: CallRecord,
  resultBlock: ResultBlock | RawResult | undefined,
  ambiguous: boolean,
): boolean | null => {
  if (ambiguous) {
    return null;
  }
  if (resultBlock) {
    // In a native Claude tool_result, omitted is_error means a normal result.
    return !(resultBlock.is_error ?? false);
  }
  const isError = record.metadata?.tool_result_is_error;
  return record.response && isError !== undefined ? !isError : null;
};

const resultText = (content: unknown): string | undefined => {
  const parsed = claudeTextContentSchema.safeParse(content);
  if (!parsed.success) {
    return undefined;
  }
  return typeof parsed.data === 'string'
    ? parsed.data
    : parsed.data.map((entry) => entry.text).join('\n\n');
};

/** Which MCP server and tool a Claude call addresses, if the target covers it. */
const mcpIdentity = (target: EvalInterface, functionName: string) => {
  if (isMcpInterface(target)) {
    const prefix = `mcp__${target.server_name}__`;
    return functionName.startsWith(prefix)
      ? { server: target.server_name, tool: functionName.slice(prefix.length) }
      : null;
  }
  const pluginMcp = target.kind === 'plugin' ? /^mcp__(.+?)__(.+)$/u.exec(functionName) : null;
  return pluginMcp ? { server: pluginMcp[1] ?? '', tool: pluginMcp[2] ?? '' } : null;
};

const callEvidence = (context: ReadContext, call: ToolCall, matches: Response[]): Reference[] => [
  ...context.source.data.steps
    .filter((entry) => entry.tool_calls?.some((tool) => tool.tool_call_id === call.tool_call_id))
    .map((entry) => entry.reference),
  ...matches.map((entry) => entry.reference),
];

const describeCall = (context: ReadContext, step: Step, call: ToolCall): CallRecord => {
  const conflicting =
    context.allCalls.filter((entry) => entry.tool_call_id === call.tool_call_id).length > 1;
  const matches = context.responses.filter((result) => result.source_call_id === call.tool_call_id);
  const response = !conflicting && matches.length === 1 ? matches[0] : undefined;
  const parsed = claudeToolResultSchema.safeParse(response?.extra);
  const metadata = parsed.success ? parsed.data : undefined;
  return {
    call,
    conflicting,
    matches,
    response,
    metadata,
    raw: metadata?.tool_result_metadata?.raw_tool_result,
    common: {
      id: call.tool_call_id,
      arguments: call.arguments,
      ...(step.timestamp ? { timestamp: step.timestamp } : {}),
      evidence: callEvidence(context, call, matches),
    },
  };
};

const nativeShellResult = (metadata: ResultMetadata | undefined): NativeShell | undefined => {
  const parsed = claudeShellResultSchema.safeParse(metadata?.tool_result_metadata?.tool_use_result);
  return parsed.success ? parsed.data : undefined;
};

const pushShell = (context: ReadContext, record: CallRecord): void => {
  const { call, conflicting, matches, response, metadata, raw, common } = record;
  const native = nativeShellResult(metadata);
  const clash = conflicting || matches.length > 1;
  const args = claudeShellArgumentsSchema.safeParse(call.arguments);
  context.observations.shell.push({
    ...common,
    command: args.success && !conflicting ? args.data.command : null,
    state: shellState(clash, native, response),
    interpretation: 'pending',
    limitations: shellLimitations(clash, native),
    ...parseRecordedOutput(native?.interrupted ? undefined : native?.stdout),
    exit_code: shellExitCode(native, raw, metadata),
  });
};

const selectResultBlock = (
  record: CallRecord,
  nativeMatches: NativeResult[],
  nativeResult: NativeResult | undefined,
) =>
  record.conflicting || nativeMatches.length > 1 ? undefined : (nativeResult?.block ?? record.raw);

const pushMcp = (
  context: ReadContext,
  record: CallRecord,
  identity: { server: string; tool: string },
): void => {
  const nativeMatches = context.nativeResults.filter(
    (result) => result.block.tool_use_id === record.call.tool_call_id,
  );
  const nativeResult =
    !record.conflicting && nativeMatches.length === 1 ? nativeMatches[0] : undefined;
  const resultBlock = selectResultBlock(record, nativeMatches, nativeResult);
  context.observations.mcp.push({
    ...record.common,
    server: identity.server,
    evidence: [...record.common.evidence, ...(nativeResult ? [nativeResult.reference] : [])],
    tool: identity.tool,
    success: mcpSuccess(record, resultBlock, nativeMatches.length > 1),
    ...parseRecordedOutput(resultText(resultBlock?.content)),
  });
};

const readCall = (context: ReadContext, step: Step, call: ToolCall): void => {
  const record = describeCall(context, step, call);
  if (call.function_name === 'Bash') {
    pushShell(context, record);
  }
  const identity = mcpIdentity(context.target, call.function_name);
  if (identity) {
    pushMcp(context, record, identity);
  }
};

export const readClaudeCallObservations = async (
  directory: string,
  target: EvalInterface,
  source: TaskTrajectory,
) => {
  const observations = emptyCallObservations();
  const nativeResults =
    target.kind !== 'cli' ? await readNativeToolResults(directory, source.path) : [];
  const responses = collectResponses(source);
  const allCalls = source.data.steps.flatMap((step) => step.tool_calls ?? []);
  const context: ReadContext = { target, source, observations, nativeResults, responses, allCalls };
  const seen = new Set<string>();
  for (const step of source.data.steps) {
    for (const call of step.tool_calls ?? []) {
      if (seen.has(call.tool_call_id)) {
        continue;
      }
      seen.add(call.tool_call_id);
      readCall(context, step, call);
    }
  }
  if (target.kind === 'plugin') {
    observations.call_coverage = allCalls.every(
      (call) =>
        responses.filter((response) => response.source_call_id === call.tool_call_id).length === 1,
    )
      ? 'complete'
      : 'partial';
  }
  return observations;
};
