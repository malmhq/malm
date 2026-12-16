import type { AsyncLocalStorage } from 'node:async_hooks';
import { writeSync } from 'node:fs';
import {
  ROOT_CONTEXT,
  trace,
  SpanStatusCode,
  TraceFlags,
  type Span,
  type Tracer,
} from '@opentelemetry/api';
import { traceparentSchema } from '@malm/contracts';
import { reportFailure } from './diagnostics.ts';
import { addDuration, type Tally } from './tallies.ts';

type PhaseName =
  | 'inputs'
  | 'preparation'
  | 'execution'
  | 'grade'
  | 'judge'
  | 'render'
  | 'evidence'
  | 'cleanup'
  | 'recovery'
  | 'publication';

type PhaseRequest = {
  scope: {
    organization_id: string;
    evaluation_id: string;
    execution_id: string;
    request_id: string;
  };
  parent: string | undefined;
};

export const parentContext = (parent?: string | string[]) => {
  let context = ROOT_CONTEXT;
  const parsed = traceparentSchema.safeParse(parent);
  if (parsed.success) {
    context = trace.setSpanContext(context, {
      traceId: parsed.data.slice(3, 35),
      spanId: parsed.data.slice(36, 52),
      traceFlags: Number.parseInt(parsed.data.slice(53), 16) & TraceFlags.SAMPLED,
      isRemote: true,
    });
  }
  return context;
};

export const createPhaseRunner = (runtime: {
  tracer: Tracer;
  activeSpan: AsyncLocalStorage<Span>;
  phases: Map<string, Tally>;
  identity: { service_name: string; service_version: string };
}) => {
  const { tracer, activeSpan, phases, identity } = runtime;
  return async <T>(phase: PhaseName, request: PhaseRequest, work: () => Promise<T>): Promise<T> => {
    const { scope } = request;
    const started = performance.now();
    const span = tracer.startSpan(`eval.${phase}`, {}, parentContext(request.parent));
    span.setAttributes({
      'malm.organization.id': scope.organization_id,
      'malm.evaluation.id': scope.evaluation_id,
      'malm.execution.id': scope.execution_id,
      'malm.request.id': scope.request_id,
    });
    const log = (event: string, outcome: string) => {
      try {
        writeSync(
          process.stderr.fd,
          JSON.stringify({
            timestamp: new Date().toISOString(),
            severity: outcome === 'failed' ? 'ERROR' : 'INFO',
            ...identity,
            event,
            phase,
            outcome,
            ...scope,
            trace_id: span.spanContext().traceId,
            span_id: span.spanContext().spanId,
            duration_ms: Math.max(0, performance.now() - started),
          }) + '\n',
        );
      } catch {
        reportFailure('export');
      }
    };
    log('eval_phase_started', 'started');
    let outcome = 'failed';
    try {
      const result = await activeSpan.run(span, work);
      outcome = 'completed';
      return result;
    } finally {
      if (outcome === 'failed') {
        span.setStatus({ code: SpanStatusCode.ERROR });
      }
      span.setAttribute('malm.outcome', outcome);
      addDuration(
        phases,
        `phase="${phase}",outcome="${outcome}"`,
        Math.max(0, performance.now() - started) / 1000,
      );
      log('eval_phase_finished', outcome);
      span.end();
    }
  };
};

export const createSpanRunner =
  (tracer: Tracer, activeSpan: AsyncLocalStorage<Span>) =>
  async <T>(name: string, parent: Span | undefined, work: () => Promise<T>): Promise<T> => {
    const context = parent ? trace.setSpan(ROOT_CONTEXT, parent) : ROOT_CONTEXT;
    const span = tracer.startSpan(name, {}, context);
    try {
      return await activeSpan.run(span, work);
    } catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw error;
    } finally {
      span.end();
    }
  };
