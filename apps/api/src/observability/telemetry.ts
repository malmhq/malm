export { startMetricsServer } from './metrics.ts';
import {
  ROOT_CONTEXT,
  context,
  trace,
  SpanKind,
  SpanStatusCode,
  TraceFlags,
  type Span,
} from '@opentelemetry/api';
import { traceparentSchema, type OperationTelemetry } from '@malm/contracts';
import { proxyProviderSchema, sdkProviderSchema } from './telemetry.schema.ts';
import { createOperationTelemetry } from './operations.ts';
import { renderMetrics } from './metrics-text.ts';
import { createHttpTally } from './tallies.ts';

/** Capabilities consumed by background services; the exporter is started by the `instrument.ts` loader. */
export type ServiceTelemetry = {
  operations: OperationTelemetry;
  consumer(name: string, parent?: string, startTime?: Date): Span;
  traceparent(span?: Span): string | undefined;
  run<T>(span: Span, work: () => Promise<T>): Promise<T>;
  flush(): Promise<void>;
  shutdown(): Promise<void>;
  metrics(): string;
};

const parentContext = (parent?: string | string[]) => {
  let parentContext = ROOT_CONTEXT;
  const parsed = traceparentSchema.safeParse(parent);
  if (parsed.success) {
    parentContext = trace.setSpanContext(parentContext, {
      traceId: parsed.data.slice(3, 35),
      spanId: parsed.data.slice(36, 52),
      traceFlags: Number.parseInt(parsed.data.slice(53), 16) & TraceFlags.SAMPLED,
      isRemote: true,
    });
  }
  return parentContext;
};

/** Run work with `span` active, so spans it starts become its children; the caller ends the span. */
const run = async <T>(span: Span, work: () => Promise<T>): Promise<T> => {
  try {
    return await context.with(trace.setSpan(context.active(), span), work);
  } catch (error) {
    span.setStatus({ code: SpanStatusCode.ERROR });
    throw error;
  }
};

/** The `traceparent` of the span, or of the active span when none is given. */
const traceparentOf = (span = trace.getActiveSpan()) => {
  if (!span) {
    return undefined;
  }
  const { traceId, spanId, traceFlags } = span.spanContext();
  const parent = traceparentSchema.safeParse(
    `00-${traceId}-${spanId}-${String(traceFlags & TraceFlags.SAMPLED).padStart(2, '0')}`,
  );
  return parent.success ? parent.data : undefined;
};

const sdkProvider = () => {
  const provider = trace.getTracerProvider();
  const proxy = proxyProviderSchema.safeParse(provider);
  return sdkProviderSchema.safeParse(proxy.success ? proxy.data.getDelegate() : provider).data;
};

export const createTelemetry = ({ serviceName = 'malm-api' }: { serviceName?: string } = {}) => {
  const tracer = trace.getTracer(serviceName);
  const operations = createOperationTelemetry(
    (operation) => tracer.startSpan(operation, { kind: SpanKind.CLIENT }),
    serviceName,
  );
  const http = createHttpTally();
  return {
    operations,
    finish: http.record,
    run,
    consumer: (name: string, parent?: string, startTime?: Date) =>
      tracer.startSpan(
        name,
        { kind: SpanKind.CONSUMER, ...(startTime ? { startTime } : {}) },
        parentContext(parent),
      ),
    traceparent: traceparentOf,
    flush: async () => sdkProvider()?.forceFlush(),
    shutdown: async () => sdkProvider()?.shutdown(),
    metrics: () =>
      renderMetrics({
        requests: http.requests,
        durations: http.durations,
        collected: operations.metrics(),
      }),
  };
};
