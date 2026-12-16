import { writeSync } from 'node:fs';
import type { Readable } from 'node:stream';
import { SpanStatusCode } from '@opentelemetry/api';
import type { Span } from '@opentelemetry/api';
import type { z } from 'zod';
import { dependencyErrorSchema } from '@malm/contracts';
import type { dependencyOperationSchema, dependencyOutcomeSchema } from '@malm/contracts';

type Operation = z.infer<typeof dependencyOperationSchema>;
type Outcome = z.infer<typeof dependencyOutcomeSchema>;
type State = { observations: Map<string, { count: number; seconds: number }> };
type Dependencies = {
  startSpan: (operation: Operation) => Span;
  serviceName: string;
  log: (line: string) => void;
};
type Finished = {
  operation: Operation;
  outcome: Outcome;
  duration: number;
  span: Span;
};

const resolveOutcome = (error: Error | undefined, aborted: boolean): Outcome => {
  const parsed = dependencyErrorSchema.safeParse(error);
  if (parsed.success) {
    return parsed.data.code;
  }
  return error?.name === 'AbortError'
    ? 'aborted'
    : error
      ? 'failed'
      : aborted
        ? 'aborted'
        : 'completed';
};

const observe = (state: State, { operation, outcome, duration }: Finished) => {
  const key = `operation="${operation}",outcome="${outcome}"`;
  const observation = state.observations.get(key) ?? { count: 0, seconds: 0 };
  observation.count++;
  observation.seconds += duration / 1000;
  state.observations.set(key, observation);
};

const annotateSpan = ({ operation, outcome, span }: Finished) => {
  span.setAttributes({ 'malm.operation': operation, 'malm.outcome': outcome });
  if (outcome !== 'completed') {
    span.setStatus({ code: SpanStatusCode.ERROR });
  }
};

const logFinished = (deps: Dependencies, { operation, outcome, duration, span }: Finished) => {
  const context = span.spanContext();
  try {
    deps.log(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        severity: outcome === 'completed' ? 'INFO' : 'ERROR',
        event: 'dependency_operation_finished',
        service_name: deps.serviceName,
        operation,
        outcome,
        duration_ms: duration,
        trace_id: context.traceId,
        span_id: context.spanId,
      }) + '\n',
    );
  } catch {
    // A failed log write must not fail the storage operation it describes.
  }
};

const watchBody = <T extends Readable>(
  finish: (error?: Error, aborted?: boolean) => void,
  body: T,
): T => {
  const ended = () => {
      finish();
    },
    errored = (error: Error) => {
      finish(error);
    },
    closed = () => {
      finish(body.errored ?? undefined, !body.readableEnded);
    };
  body.once('end', ended);
  body.once('error', errored);
  body.once('close', () => {
    closed();
    body.off('end', ended);
    body.off('error', errored);
  });
  if (body.readableEnded) {
    ended();
  } else if (body.destroyed) {
    closed();
  }
  return body;
};

const startOperation = (state: State, deps: Dependencies, operation: Operation) => {
  const started = performance.now();
  const span = deps.startSpan(operation);
  let done = false;
  const finish = (error?: Error, aborted = false) => {
    if (done) {
      return;
    }
    done = true;
    const finished = {
      operation,
      outcome: resolveOutcome(error, aborted),
      duration: Math.max(0, performance.now() - started),
      span,
    };
    observe(state, finished);
    annotateSpan(finished);
    logFinished(deps, finished);
    span.end();
  };
  return { finish, watch: <T extends Readable>(body: T) => watchBody(finish, body) };
};

const renderMetrics = ({ observations }: State) =>
  !observations.size
    ? ''
    : '# TYPE malm_dependency_operations_total counter\n' +
      [...observations]
        .map(
          ([labels, value]) => `malm_dependency_operations_total{${labels}} ${String(value.count)}`,
        )
        .join('\n') +
      '\n' +
      '# TYPE malm_dependency_operation_duration_seconds summary\n' +
      [...observations]
        .map(
          ([labels, value]) =>
            `malm_dependency_operation_duration_seconds_count{${labels}} ${String(value.count)}\nmalm_dependency_operation_duration_seconds_sum{${labels}} ${String(value.seconds)}`,
        )
        .join('\n') +
      '\n';

export const createOperationTelemetry = (
  startSpan: (operation: Operation) => Span,
  serviceName: string,
  log: (line: string) => void = (line) => {
    if (writeSync(process.stderr.fd, line) !== Buffer.byteLength(line)) {
      throw new Error('Dependency log write was incomplete.');
    }
  },
) => {
  const state: State = { observations: new Map() };
  const deps = { startSpan, serviceName, log };
  const start = (operation: Operation) => startOperation(state, deps, operation);
  return {
    start,
    run: async <T>(operation: Operation, work: () => Promise<T>) => {
      const observation = start(operation);
      try {
        const result = await work();
        observation.finish();
        return result;
      } catch (error) {
        observation.finish(error instanceof Error ? error : new Error());
        throw error;
      }
    },
    stream: async <T extends Readable>(operation: Operation, work: () => Promise<T>) => {
      const observation = start(operation);
      try {
        return observation.watch(await work());
      } catch (error) {
        observation.finish(error instanceof Error ? error : new Error());
        throw error;
      }
    },
    metrics: () => renderMetrics(state),
  };
};
