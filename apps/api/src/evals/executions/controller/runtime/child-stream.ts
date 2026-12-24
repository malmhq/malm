import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { controllerChildEnvironment } from '../control.ts';
import type { BoundedChildInput } from './child-input.ts';
import { InvariantError } from '@malm/contracts';

/** Same size as Node's `execFile` maxBuffer; the tail of stderr is all a failure message needs. */
export const STDERR_TAIL_LIMIT = 1024 * 1024;
/** Left at the start of a cut stderr so a reader knows earlier output is gone. */
export const STDERR_CUT_MARKER = '[earlier stderr output dropped]\n';
/**
 * Longest framed runtime line: the largest legitimate frame is a request
 * (65,536 bytes, checked in `runtimeFrameKind`); the result frame is a few hundred.
 */
const FRAME_LINE_LIMIT = 128 * 1024;
/**
 * Longest pod line and total pod stdout. A pod prints one JSON reply that the
 * controller parses (capture manifests, prepared candidates, and a report reply
 * with one trace entry per trial and no schema cap: 8 MiB holds about 33,000 trials);
 * a cut reply must never parse as complete, so overflow fails the child.
 */
const POD_STDOUT_LIMIT = 8 * 1024 * 1024;

/** The live stream of one bounded child and what it has framed so far. */
export type ChildStream = {
  child: ChildProcessWithoutNullStreams;
  failure: Error | undefined;
  stopping: boolean;
  stdout: string;
  stderr: string;
  stderrCut: boolean;
  /** The cut left the middle of a line; drop the rest of it up to the next newline. */
  stderrSkipLine: boolean;
  partial: string;
  ready: boolean;
  handlers: Set<Promise<void>>;
  stop: () => void;
};

/** How the controller proves and feeds the child on the other end of the stream. */
export type ChildFraming = {
  /** A pod child writes plain output; a compute runtime speaks controller frames. */
  pod: boolean;
  /** A local child needs no identity greeting; the controller writes its invocation at once. */
  local: boolean;
  /** Capture and pod children receive one invocation and then end of input. */
  singleShot: boolean;
  greeting: string | undefined;
  invocation: object | undefined;
  dispatch: BoundedChildInput['dispatch'];
  observe: BoundedChildInput['observe'];
  signal: AbortSignal;
};

/** Spawns one bounded child process; the local provider runtime uses this directly. */
export const spawnProcessStream = (
  config: ExecutionControllerConfig,
  command: { file: string; args: string[]; environment?: Record<string, string> },
  options: { ready: boolean; signal: AbortSignal },
) => {
  const child = spawn(command.file, command.args, {
    env: { ...controllerChildEnvironment(config), ...command.environment },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const stream: ChildStream = {
    child,
    failure: undefined,
    stopping: false,
    stdout: '',
    stderr: '',
    stderrCut: false,
    stderrSkipLine: false,
    partial: '',
    ready: options.ready,
    handlers: new Set<Promise<void>>(),
    stop: () => {
      if (stream.stopping) {
        return;
      }
      stream.stopping = true;
      // Disconnect the stream.
      child.kill('SIGTERM');
    },
  };
  options.signal.addEventListener('abort', stream.stop, { once: true });
  if (options.signal.aborted) {
    stream.stop();
  }
  return stream;
};

const acceptGreeting = (stream: ChildStream, framing: ChildFraming, line: string) => {
  if (line !== framing.greeting) {
    throw new InvariantError(
      framing.pod
        ? 'Child stream belongs to a different child or release.'
        : 'Compute runtime stream belongs to a different child or release.',
    );
  }
  framing.signal.throwIfAborted();
  stream.ready = true;
  const invocation = JSON.stringify(framing.invocation) + '\n';
  if (framing.singleShot) {
    stream.child.stdin.end(invocation);
  } else {
    stream.child.stdin.write(invocation);
  }
};

const dispatchRequest = (stream: ChildStream, framing: ChildFraming, line: string) => {
  const { dispatch } = framing;
  if (!dispatch) {
    throw new InvariantError('Runtime has no controller channel.');
  }
  const handler = dispatch(line.slice('request '.length))
    .then((reply) => {
      if (!stream.failure && !stream.child.stdin.destroyed) {
        stream.child.stdin.write(JSON.stringify(reply) + '\n');
      }
    })
    .catch((error: unknown) => {
      stream.failure ??= error instanceof Error ? error : new Error('Runtime coordination failed.');
      stream.stop();
    });
  stream.handlers.add(handler);
  void handler.then(() => stream.handlers.delete(handler));
};

/** Which controller frame a runtime line is; frames end once the result arrives. */
const runtimeFrameKind = (stream: ChildStream, line: string) => {
  if (stream.stdout) {
    return undefined;
  }
  if (line.startsWith('telemetry ') && Buffer.byteLength(line) <= 1024) {
    return 'telemetry';
  }
  if (line.startsWith('request ') && Buffer.byteLength(line) <= 65536) {
    return 'request';
  }
  if (line.startsWith('result ') && stream.handlers.size === 0) {
    return 'result';
  }
  return undefined;
};

const acceptRuntimeFrame = (stream: ChildStream, framing: ChildFraming, line: string) => {
  switch (runtimeFrameKind(stream, line)) {
    case 'telemetry':
      try {
        framing.observe?.(line.slice('telemetry '.length));
      } catch {
        /* Monitoring cannot change execution authority. */
      }
      return;
    case 'request':
      dispatchRequest(stream, framing, line);
      return;
    case 'result':
      stream.stdout = line.slice('result '.length);
      return;
    case undefined:
      throw new InvariantError('Unexpected runtime controller frame.');
  }
};

const acceptLine = (stream: ChildStream, framing: ChildFraming, line: string) => {
  if (!stream.ready) {
    acceptGreeting(stream, framing, line);
  } else if (framing.pod && framing.observe && runtimeFrameKind(stream, line) === 'telemetry') {
    acceptRuntimeFrame(stream, framing, line);
  } else if (framing.pod) {
    if (stream.stdout.length + line.length + 1 > POD_STDOUT_LIMIT) {
      // Nothing is left half-framed, so the wait reports this error, not an incomplete frame.
      stream.partial = '';
      throw new InvariantError(`Child output exceeded ${String(POD_STDOUT_LIMIT)} characters.`);
    }
    stream.stdout += line + '\n';
  } else {
    acceptRuntimeFrame(stream, framing, line);
  }
};
const acceptOutput = (stream: ChildStream, framing: ChildFraming, value: string) => {
  stream.partial += value;
  for (
    let newline = stream.partial.indexOf('\n');
    newline >= 0;
    newline = stream.partial.indexOf('\n')
  ) {
    const line = stream.partial.slice(0, newline);
    stream.partial = stream.partial.slice(newline + 1);
    acceptLine(stream, framing, line);
  }
  const lineLimit = framing.pod ? POD_STDOUT_LIMIT : FRAME_LINE_LIMIT;
  if (stream.partial.length > lineLimit) {
    // Nothing is left half-framed, so the wait reports this error, not an incomplete frame.
    stream.partial = '';
    throw new InvariantError(`Child output line exceeded ${String(lineLimit)} characters.`);
  }
};

/** What is left of a chunk once the dropped line's end is behind it; undefined while still inside it. */
const afterSkippedLine = (stream: ChildStream, value: string) => {
  if (!stream.stderrSkipLine) {
    return value;
  }
  const end = value.indexOf('\n');
  if (end < 0) {
    return undefined;
  }
  stream.stderrSkipLine = false;
  return value.slice(end + 1);
};

/** The last half-limit of `kept`, starting on a line boundary; `skipLine` when its line goes on. */
const cutAtLine = (kept: string) => {
  // Cutting to half leaves room to grow, so a flood of small writes does not re-slice every chunk.
  const tail = kept.slice(-(STDERR_TAIL_LIMIT / 2 - STDERR_CUT_MARKER.length));
  const dropped = kept.length - tail.length;
  if (kept[dropped - 1] === '\n') {
    return { text: tail, skipLine: false };
  }
  const newline = tail.indexOf('\n');
  return newline < 0
    ? { text: '', skipLine: true }
    : { text: tail.slice(newline + 1), skipLine: false };
};

/** Keeps the end of stderr, cut on a line boundary so redaction never sees half a line. */
const acceptStderr = (stream: ChildStream, chunk: string) => {
  const value = afterSkippedLine(stream, chunk);
  if (value === undefined) {
    return;
  }
  if (stream.stderr.length + value.length <= STDERR_TAIL_LIMIT) {
    stream.stderr += value;
    return;
  }
  const body = stream.stderrCut ? stream.stderr.slice(STDERR_CUT_MARKER.length) : stream.stderr;
  const kept = body + value;
  const cut = cutAtLine(kept);
  stream.stderrCut = true;
  stream.stderrSkipLine = cut.skipLine;
  stream.stderr = STDERR_CUT_MARKER + cut.text;
};

/** Frames stdout, collects stderr and stops the child on the first invalid output. */
export const attachChildFraming = (stream: ChildStream, framing: ChildFraming) => {
  for (const [output, write] of [
    [
      stream.child.stdout,
      (value: string) => {
        acceptOutput(stream, framing, value);
      },
    ],
    [
      stream.child.stderr,
      (value: string) => {
        acceptStderr(stream, value);
      },
    ],
  ] as const) {
    const decoder = new StringDecoder('utf8');
    output.on('data', (data: Buffer) => {
      if (stream.failure) {
        return;
      }
      try {
        write(decoder.write(data));
      } catch (error) {
        stream.failure ??= error instanceof Error ? error : new Error('Invalid runtime output.');
        stream.stop();
      }
    });
  }
  stream.child.stdin.on('error', () => {
    stream.failure ??= new Error('Runtime invocation transfer failed.');
    stream.stop();
  });
  if (framing.local) {
    if (!framing.invocation) {
      throw new InvariantError('A local child requires its invocation.');
    }
    stream.ready = true;
    const invocation = JSON.stringify(framing.invocation) + '\n';
    if (framing.singleShot) {
      stream.child.stdin.end(invocation);
    } else {
      stream.child.stdin.write(invocation);
    }
  }
};

/** Waits for the exec session to close with a complete frame and no pending request. */
export const waitForChildStream = async (stream: ChildStream) => {
  const code = await new Promise<number | null>((resolve, reject) => {
    stream.child.once('error', reject);
    stream.child.once('close', resolve);
  });
  if (!stream.ready || stream.partial || stream.handlers.size > 0) {
    throw new InvariantError(
      'Runtime closed with an incomplete controller frame or pending request.',
    );
  }
  if (stream.failure) {
    throw stream.failure;
  }
  return code;
};
