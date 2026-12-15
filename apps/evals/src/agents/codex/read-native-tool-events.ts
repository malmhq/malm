import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseJson } from '@malm/contracts';
import type { CallOrdering } from '../../evidence/observations.schema.ts';
import { isDeepStrictEqual } from 'node:util';
import { readArtifact, resolveEvidencePath } from '../../evidence/utils/read-evidence-file.ts';
import {
  codexSessionRecordSchema,
  codexToolEventSchema,
  codexToolTimingSchema,
  type CodexToolEvent,
} from './schemas/native-tool-event.schema.ts';

type NativeEvent = {
  item: CodexToolEvent['payload']['item'];
  ordering?: CallOrdering;
  timestamp: string;
  reference: { path: string; line: number };
};

type SessionRecord = {
  value: ReturnType<typeof parseJson>;
  line: number;
  session: string;
  turn?: string;
};

type ReadState = {
  taskCallIds: Set<string>;
  events: Map<string, NativeEvent>;
  limitations: string[];
  anchoredCallIds: Set<string>;
  conflictingIds: Set<string>;
};

/** One session file's records plus the turn and invocation indexes built while reading it. */
type SessionScan = {
  state: ReadState;
  path: string;
  session: string;
  turn: string | undefined;
  records: SessionRecord[];
  taskTurns: Set<string>;
  invocations: Map<string, number[]>;
};

type SessionRecordPayload = ReturnType<typeof codexSessionRecordSchema.parse>['payload'];

const invocationId = (type: string, payload: SessionRecordPayload): string | undefined =>
  type === 'response_item' && ['function_call', 'custom_tool_call'].includes(payload.type ?? '')
    ? payload.call_id
    : undefined;

const endsTurn = (type: string, payload: SessionRecordPayload): boolean =>
  type === 'event_msg' && ['task_complete', 'turn_aborted'].includes(payload.type ?? '');

const startsTurn = (type: string, payload: SessionRecordPayload): boolean =>
  type === 'turn_context' || (type === 'event_msg' && payload.type === 'task_started');

const parseLine = (line: string): { value: ReturnType<typeof parseJson> } | null => {
  try {
    return { value: parseJson(line) };
  } catch {
    return null;
  }
};

const trackInvocation = (scan: SessionScan, callId: string, line: number): void => {
  const key = `${scan.session}:${callId}`;
  scan.invocations.set(key, [...(scan.invocations.get(key) ?? []), line]);
  if (scan.state.taskCallIds.has(callId)) {
    scan.state.anchoredCallIds.add(callId);
    if (scan.turn) {
      scan.taskTurns.add(`${scan.session}:${scan.turn}`);
    }
  }
};

/** Update the running session and turn, and index tool invocations, for one record. */
const trackRecord = (
  scan: SessionScan,
  { type, payload }: { type: string; payload: SessionRecordPayload },
  line: number,
): void => {
  if (type === 'session_meta' && payload.id) {
    scan.session = payload.id;
  }
  if (startsTurn(type, payload)) {
    scan.turn = payload.turn_id;
  }
  const callId = invocationId(type, payload);
  if (callId) {
    trackInvocation(scan, callId, line);
  }
};

/** Index one session file: its records, the turns holding task calls and each call's line. */
const scanSession = (state: ReadState, path: string, lines: string[]): SessionScan => {
  const scan: SessionScan = {
    state,
    path,
    session: path,
    turn: undefined,
    records: [],
    taskTurns: new Set(),
    invocations: new Map(),
  };
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) {
      continue;
    }
    const parsedLine = parseLine(line);
    if (!parsedLine) {
      state.limitations.push(
        `Native session ${path} has an incomplete or invalid record at line ${String(index + 1)}.`,
      );
      continue;
    }
    const record = codexSessionRecordSchema.safeParse(parsedLine.value);
    if (!record.success) {
      continue;
    }
    trackRecord(scan, record.data, index + 1);
    const { session, turn } = scan;
    scan.records.push({
      value: parsedLine.value,
      line: index + 1,
      session,
      ...(turn ? { turn } : {}),
    });
    if (endsTurn(record.data.type, record.data.payload)) {
      scan.turn = undefined;
    }
  }
  return scan;
};

const inTaskTurn = (scan: SessionScan, session: string, turn: string | undefined): boolean =>
  Boolean(turn && scan.taskTurns.has(`${session}:${turn}`));

/** Report a record that looked like a task tool result but did not match the supported shape. */
const noteUnsupported = (scan: SessionScan, record: SessionRecord): void => {
  const item = codexSessionRecordSchema.parse(record.value).payload.item;
  if (
    item &&
    ['McpToolCall', 'CommandExecution'].includes(item.type) &&
    (scan.state.taskCallIds.has(item.id) || inTaskTurn(scan, record.session, record.turn))
  ) {
    scan.state.limitations.push(
      `Native task result ${item.id} has an unsupported format at ${scan.path}:${String(record.line)}; no native result was inferred.`,
    );
  }
};

const clockOrdering = (
  path: string,
  line: number,
  timing: ReturnType<typeof codexToolTimingSchema.safeParse>,
): CallOrdering | undefined =>
  timing.success
    ? {
        scope: path,
        basis: 'clock',
        started: timing.data.payload.started_at_ms,
        completed: timing.data.payload.completed_at_ms,
        evidence: [{ path, line }],
      }
    : undefined;

const traceOrdering = (
  path: string,
  line: number,
  started: number | undefined,
): CallOrdering | undefined =>
  started !== undefined && started < line
    ? {
        scope: path,
        basis: 'trace',
        started,
        completed: line,
        evidence: [
          { path, line: started },
          { path, line },
        ],
      }
    : undefined;

/** Whether the event belongs to the task; unassignable executions leave a limitation. */
const belongsToTask = (
  scan: SessionScan,
  record: SessionRecord,
  parsed: CodexToolEvent,
): boolean => {
  const { item, thread_id, turn_id } = parsed.payload;
  const eventTurn = turn_id ?? record.turn;
  if (
    scan.state.taskCallIds.has(item.id) ||
    inTaskTurn(scan, thread_id ?? record.session, eventTurn)
  ) {
    return true;
  }
  if (!eventTurn) {
    scan.state.limitations.push(
      `Native execution ${item.id} could not be assigned to a task turn (${scan.path}:${String(record.line)}).`,
    );
  }
  return false;
};

const nativeOrdering = (
  scan: SessionScan,
  record: SessionRecord,
  key: string,
): CallOrdering | undefined => {
  const starts = scan.invocations.get(key);
  const started = starts?.length === 1 ? starts[0] : undefined;
  const timing = codexToolTimingSchema.safeParse(record.value);
  return (
    clockOrdering(scan.path, record.line, timing) ?? traceOrdering(scan.path, record.line, started)
  );
};

const recordEvent = (scan: SessionScan, record: SessionRecord, parsed: CodexToolEvent): void => {
  if (!belongsToTask(scan, record, parsed)) {
    return;
  }
  const { state, path } = scan;
  const { item, thread_id } = parsed.payload;
  const key = `${thread_id ?? record.session}:${item.id}`;
  const previous = state.events.get(key);
  if (previous) {
    if (!isDeepStrictEqual(previous.item, item)) {
      state.conflictingIds.add(key);
    }
    return;
  }
  const ordering = ['completed', 'failed'].includes(item.status)
    ? nativeOrdering(scan, record, key)
    : undefined;
  state.events.set(key, {
    item,
    ...(ordering ? { ordering } : {}),
    timestamp: parsed.timestamp,
    reference: { path, line: record.line },
  });
};

const readSessionFile = async (
  state: ReadState,
  directory: string,
  path: string,
): Promise<void> => {
  const source = await readArtifact(directory, path);
  if (source.status !== 'available') {
    state.limitations.push(`Native session ${path} is ${source.reason}.`);
    return;
  }
  const scan = scanSession(state, path, source.data.toString('utf8').split('\n'));
  for (const record of scan.records) {
    const parsed = codexToolEventSchema.safeParse(record.value);
    if (parsed.success) {
      recordEvent(scan, record, parsed.data);
    } else {
      noteUnsupported(scan, record);
    }
  }
};

/** Anchor native turns to Harbor task calls; nested executions have their own IDs. */
export const readCodexToolEvents = async (
  directory: string,
  agentPath: string,
  taskCallIds: Set<string>,
) => {
  const state: ReadState = {
    taskCallIds,
    events: new Map(),
    limitations: [],
    anchoredCallIds: new Set(),
    conflictingIds: new Set(),
  };
  let files: string[];
  try {
    const root = await resolveEvidencePath(directory, join(agentPath, 'sessions'));
    files = (await readdir(root, { recursive: true })).filter((file) => file.endsWith('.jsonl'));
  } catch {
    return {
      events: state.events,
      anchoredCallIds: state.anchoredCallIds,
      limitations: [
        'Native Codex sessions are missing or inaccessible; detailed tool results are unavailable.',
      ],
    };
  }
  for (const file of files) {
    await readSessionFile(state, directory, join(agentPath, 'sessions', file));
  }
  for (const id of state.conflictingIds) {
    state.events.delete(id);
    state.limitations.push(`Native tool result ${id} has conflicting records; it was not used.`);
  }
  return {
    events: state.events,
    limitations: state.limitations,
    anchoredCallIds: state.anchoredCallIds,
  };
};
