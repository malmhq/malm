import { writeSync } from 'node:fs';
import type { Readable } from 'node:stream';
import { SpanStatusCode } from '@opentelemetry/api';
import type { Span } from '@opentelemetry/api';
import type { z } from 'zod';
import { InvariantError, dependencyErrorSchema } from '@malm/contracts';
import type { dependencyOperationSchema, dependencyOutcomeSchema } from '@malm/contracts';

type Operation = z.infer<typeof dependencyOperationSchema>;
type Outcome = z.infer<typeof dependencyOutcomeSchema>;
type State = {
  observations: Map<string, { count: number; seconds: number }>;
  failures: number;
  droppedLogs: number;
};
type Dependencies = {
  startSpan: (operation: Operation) => Span;
  serviceName: string;
  log: (line: string) => void;
};
type Finished = {
  operation: Operation;
  outcome: Outcome;
  duration: number;
  span: Span | undefined;
};

/** Telemetry never breaks the operation it observes; a failure is only counted. */
const safe = (state: State, work: () => void) => {
  try {
    work();
  } catch {
    state.failures++;
  }
};

const resolveOutcome = (state: State, error: Error | undefined, aborted: boolean): Outcome => {
  let outcome: Outcome = error ? 'failed' : aborted ? 'aborted' : 'completed';
  safe(state, () => {
    const parsed = dependencyErrorSchema.safeParse(error);
    if (parsed.success) {
      outcome = parsed.data.code;
    } else if (error?.name === 'AbortError') {
      outcome = 'aborted';
    }
  });
  return outcome;
};

const observe = (state: State, { operation, outcome, duration }: Finished) => {
  safe(state, () => {
    const key = `operation="${operation}",outcome="${outcome}"`;
    const observation = state.observations.get(key) ?? { count: 0, seconds: 0 };
    observation.count++;
    observation.seconds += duration / 1000;
    state.observations.set(key, observation);
  });
};

const annotateSpan = (state: State, { operation, outcome, span }: Finished) => {
  safe(state, () => {
    span?.setAttributes({ 'malm.operation': operation, 'malm.outcome': outcome });
    if (outcome !== 'completed') {
      span?.setStatus({ code: SpanStatusCode.ERROR });
    }
  });
};

const logFinished = (state: State, deps: Dependencies, finished: Finished) => {
  const { operation, outcome, duration, span } = finished;
  safe(state, () => {
    const context = span?.spanContext();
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
          ...(context ? { trace_id: context.traceId, span_id: context.spanId } : {}),
        }) + '\n',
      );
    } catch {
      state.droppedLogs++;
    }
  });
};

const watchBody = <T extends Readable>(
  state: State,
  finish: (error?: Error, aborted?: boolean) => void,
  body: T,
): T => {
  safe(state, () => {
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
  });
  return body;
};

const startOperation = (state: State, deps: Dependencies, operation: Operation) => {
  const started = performance.now();
  let span: Span | undefined,
    done = false;
  safe(state, () => {
    span = deps.startSpan(operation);
  });
  const finish = (error?: Error, aborted = false) => {
    if (done) {
      return;
    }
    done = true;
    const outcome = resolveOutcome(state, error, aborted);
    const finished = {
      operation,
      outcome,
      duration: Math.max(0, performance.now() - started),
      span,
    };
    observe(state, finished);
    annotateSpan(state, finished);
    logFinished(state, deps, finished);
    safe(state, () => {
      span?.end();
    });
  };
  return { finish, watch: <T extends Readable>(body: T) => watchBody(state, finish, body) };
};

const renderMetrics = ({ observations, failures, droppedLogs }: State) =>
  !observations.size && !failures && !droppedLogs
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
      '\n' +
      `# TYPE malm_dependency_logs_dropped_total counter\nmalm_dependency_logs_dropped_total ${String(droppedLogs)}\n` +
      `# TYPE malm_dependency_telemetry_failures_total counter\nmalm_dependency_telemetry_failures_total ${String(failures)}\n`;

export const createOperationTelemetry = (
  startSpan: (operation: Operation) => Span,
  serviceName: string,
  log: (line: string) => void = (line) => {
    if (writeSync(process.stderr.fd, line) !== Buffer.byteLength(line)) {
      throw new InvariantError('Dependency log write was incomplete.');
    }
  },
) => {
  const state: State = { observations: new Map(), failures: 0, droppedLogs: 0 };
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
