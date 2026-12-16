import {
  ROOT_CONTEXT,
  trace,
  SpanKind,
  SpanStatusCode,
  TraceFlags,
  type Span,
  type Tracer,
} from '@opentelemetry/api';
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
import { pino, type Logger } from 'pino';
import { traceparentSchema, type OperationTelemetry } from '@malm/contracts';
import { createOperationTelemetry } from './operations.ts';

/** Capabilities consumed by background services; exporters remain owned by the application. */
export type ServiceTelemetry = {
  operations: OperationTelemetry;
  consumer(name: string, parent?: string, startTime?: Date): Span;
  traceparent(span?: Span): string | undefined;
  run<T>(name: string, parent: Span | undefined, work: () => Promise<T>): Promise<T>;
  flush(): Promise<void>;
  shutdown(): Promise<void>;
};

type TelemetryOptions = {
  exporter?: SpanExporter;
  sampleRatio?: number;
  serviceName?: string;
  logger?: Logger;
  serviceVersion?: string;
  environment?: string;
};

const createProvider = (options: TelemetryOptions) =>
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
    spanProcessors: options.exporter
      ? [
          new BatchSpanProcessor({
            exporter: options.exporter,
            maxQueueSize: 512,
            maxExportBatchSize: 64,
            scheduledDelayMillis: 1000,
            exportTimeoutMillis: 1000,
          }),
        ]
      : [],
  });

const parentContext = (parent?: string | string[]) => {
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

const createSpanRunner =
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
  const provider = createProvider(options);
  const tracer = provider.getTracer(serviceName, '0.1.0');
  const activeSpan = new AsyncLocalStorage<Span>();
  const operations = createOperationTelemetry(
    (operation) => {
      const parent = activeSpan.getStore();
      return tracer.startSpan(
        operation,
        { kind: SpanKind.CLIENT },
        parent ? trace.setSpan(ROOT_CONTEXT, parent) : ROOT_CONTEXT,
      );
    },
    options.logger ?? pino({ level: 'silent' }),
  );
  const run = createSpanRunner(tracer, activeSpan);
  return {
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
    finish: (span: Span, status: number, outcome: 'completed' | 'aborted' | 'timeout') => {
      span.setAttribute('http.response.status_code', status);
      if (status >= 500 || outcome !== 'completed') {
        span.setStatus({ code: SpanStatusCode.ERROR });
      }
      span.end();
    },
    run,
    consumer: (name: string, parent?: string, startTime?: Date) =>
      tracer.startSpan(
        name,
        { kind: SpanKind.CONSUMER, ...(startTime ? { startTime } : {}) },
        parentContext(parent),
      ),
    traceparent: traceparentOf,
    flush: () => provider.forceFlush(),
    shutdown: () => provider.shutdown(),
  };
};

export const createRuntimeTelemetry = (serviceName: string, logger: Logger) => {
  const config = runtimeTelemetrySchema.parse(process.env);
  return createTelemetry({
    serviceName,
    logger,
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
