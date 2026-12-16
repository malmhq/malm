import type { Readable } from 'node:stream';
import { SpanStatusCode } from '@opentelemetry/api';
import type { Span } from '@opentelemetry/api';
import type { Logger } from 'pino';
import type { z } from 'zod';
import { dependencyErrorSchema } from '@malm/contracts';
import { dependencyOperationDuration } from './instruments.ts';
import type { dependencyOperationSchema, dependencyOutcomeSchema } from '@malm/contracts';

type Operation = z.infer<typeof dependencyOperationSchema>;
type Outcome = z.infer<typeof dependencyOutcomeSchema>;
type Dependencies = {
  startSpan: (operation: Operation) => Span;
  logger: Logger;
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

const observe = ({ operation, outcome, duration }: Finished) => {
  dependencyOperationDuration.record(duration / 1000, { operation, outcome });
};

const annotateSpan = ({ operation, outcome, span }: Finished) => {
  span.setAttributes({ 'malm.operation': operation, 'malm.outcome': outcome });
  if (outcome !== 'completed') {
    span.setStatus({ code: SpanStatusCode.ERROR });
  }
};

const logFinished = (
  { logger }: Dependencies,
  { operation, outcome, duration, span }: Finished,
) => {
  const context = span.spanContext();
  try {
    logger[outcome === 'completed' ? 'info' : 'error']({
      event: 'dependency_operation_finished',
      operation,
      outcome,
      duration_ms: duration,
      trace_id: context.traceId,
      span_id: context.spanId,
    });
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

const startOperation = (deps: Dependencies, operation: Operation) => {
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
    observe(finished);
    annotateSpan(finished);
    logFinished(deps, finished);
    span.end();
  };
  return { finish, watch: <T extends Readable>(body: T) => watchBody(finish, body) };
};

export const createOperationTelemetry = (
  startSpan: (operation: Operation) => Span,
  logger: Logger,
) => {
  const deps = { startSpan, logger };
  const start = (operation: Operation) => startOperation(deps, operation);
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
  };
};
