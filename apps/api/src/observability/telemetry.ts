export { startMetricsServer } from './metrics.ts';
import { ROOT_CONTEXT, trace, SpanKind, TraceFlags, type Span } from '@opentelemetry/api';
import {
  BatchSpanProcessor,
  TracerProvider,
  TraceIdRatioBasedSampler,
  type SpanExporter,
} from '@opentelemetry/sdk-trace';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { runtimeTelemetrySchema } from './telemetry.schema.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { traceparentSchema, type OperationTelemetry } from '@malm/contracts';
import { createOperationTelemetry } from './operations.ts';
import { observeSpanBuffer } from './buffer.ts';
import { reportFailure } from './diagnostics.ts';
import { renderMetrics } from './metrics-text.ts';
import { createPhaseRunner, createSpanRunner, parentContext } from './phase-runner.ts';
import { createHttpTally, type Tally } from './tallies.ts';

/** Capabilities consumed by background services; exporters remain owned by the application. */
export type ServiceTelemetry = {
  operations: OperationTelemetry;
  consumer(name: string, parent?: string, startTime?: Date): Span;
  traceparent(span?: Span): string | undefined;
  run<T>(name: string, parent: Span | undefined, work: () => Promise<T>): Promise<T>;
  flush(): Promise<void>;
  shutdown(): Promise<void>;
  metrics(): string;
};

const observeExporter = (
  exporter: SpanExporter,
  observed: (failed: number) => void,
): SpanExporter => {
  let shutdown: Promise<void> | undefined;
  return {
    export: (spans, callback) => {
      exporter.export(spans, (result) => {
        observed(result.code ? spans.length : 0);
        if (result.code) {
          reportFailure('export');
          callback({ code: result.code, error: new Error('Telemetry export failed') });
        } else {
          callback(result);
        }
      });
    },
    shutdown: () => (shutdown ??= exporter.shutdown()),
  };
};

const settle = async (operation: 'flush' | 'shutdown', work: () => Promise<void>) => {
  try {
    await work();
  } catch {
    reportFailure(operation);
  }
};

type TelemetryOptions = {
  exporter?: SpanExporter;
  sampleRatio?: number;
  serviceName?: string;
  serviceVersion?: string;
  environment?: string;
};

const createProvider = (
  options: TelemetryOptions,
  exporter: SpanExporter | undefined,
  buffer: ReturnType<typeof observeSpanBuffer>,
) =>
  new TracerProvider({
    spanLimits: {
      attributeValueLengthLimit: 256,
      attributeCountLimit: 32,
      eventCountLimit: 0,
      linkCountLimit: 0,
    },
    resource: resourceFromAttributes({
      'service.name': options.serviceName ?? 'malm-api',
      'service.version': options.serviceVersion ?? 'development',
      'deployment.environment.name': options.environment ?? 'development',
    }),
    sampler: new TraceIdRatioBasedSampler(options.sampleRatio ?? 0.1),
    spanProcessors: exporter
      ? [
          new BatchSpanProcessor({
            exporter,
            maxQueueSize: 512,
            maxExportBatchSize: 64,
            scheduledDelayMillis: 1000,
            exportTimeoutMillis: 1000,
            selfObsMeterProvider: buffer.provider,
          }),
        ]
      : [],
  });

const traceparentOf = (span?: Span) => {
  if (!span) {
    return undefined;
  }
  const context = span.spanContext();
  const parent = traceparentSchema.safeParse(
    `00-${context.traceId}-${context.spanId}-${String(context.traceFlags & TraceFlags.SAMPLED).padStart(2, '0')}`,
  );
  return parent.success ? parent.data : undefined;
};

export const createTelemetry = (options: TelemetryOptions = {}) => {
  const serviceName = options.serviceName ?? 'malm-api';
  const exportFailure = { failedSpans: 0, healthy: true };
  const buffer = observeSpanBuffer();
  const exporter = options.exporter
    ? observeExporter(options.exporter, (count) => {
        exportFailure.failedSpans += count;
        exportFailure.healthy = count === 0;
      })
    : undefined;
  const provider = createProvider(options, exporter, buffer);
  const tracer = provider.getTracer(serviceName, '0.1.0');
  const activeSpan = new AsyncLocalStorage<Span>();
  const operations = createOperationTelemetry((operation) => {
    const parent = activeSpan.getStore();
    return tracer.startSpan(
      operation,
      { kind: operation === 'model.issue' ? SpanKind.INTERNAL : SpanKind.CLIENT },
      parent ? trace.setSpan(ROOT_CONTEXT, parent) : ROOT_CONTEXT,
    );
  }, serviceName);
  const http = createHttpTally();
  const phases = new Map<string, Tally>();
  const run = createSpanRunner(tracer, activeSpan);
  return {
    phase: createPhaseRunner({
      tracer,
      activeSpan,
      phases,
      identity: {
        service_name: serviceName,
        service_version: options.serviceVersion ?? 'development',
      },
    }),
    operations,
    start: (method: string, route: string, parent?: string | string[]) =>
      tracer.startSpan(
        'http.request',
        {
          kind: SpanKind.SERVER,
          attributes: { 'http.request.method': method, 'http.route': route },
        },
        parentContext(parent),
      ),
    finish: http.record,
    run,
    consumer: (name: string, parent?: string, startTime?: Date) =>
      tracer.startSpan(
        name,
        { kind: SpanKind.CONSUMER, ...(startTime ? { startTime } : {}) },
        parentContext(parent),
      ),
    traceparent: traceparentOf,
    flush: () => settle('flush', () => provider.forceFlush()),
    shutdown: async () => {
      await settle('shutdown', () => provider.shutdown());
      // A rejected batch flush skips the SDK's exporter shutdown.
      if (exporter) {
        await settle('shutdown', () => exporter.shutdown());
      }
    },
    metrics: () =>
      renderMetrics({
        requests: http.requests,
        durations: http.durations,
        outcomes: http.outcomes,
        phases,
        collected: operations.metrics() + buffer.metrics(),
        exportFailure,
      }),
  };
};

export const createRuntimeTelemetry = (serviceName: string) => {
  const config = runtimeTelemetrySchema.parse(process.env);
  return createTelemetry({
    serviceName,
    serviceVersion: config.OTEL_SERVICE_VERSION,
    environment: config.OTEL_DEPLOYMENT_ENVIRONMENT,
    sampleRatio: config.OTEL_TRACES_SAMPLER_ARG,
    ...(config.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT
      ? {
          exporter: new OTLPTraceExporter({
            url: config.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
            timeoutMillis: 1000,
          }),
        }
      : {}),
  });
};
