import { register } from 'node:module';
import { trace } from '@opentelemetry/api';
import { serviceVersion } from './logger.ts';
import { removeQueryValues } from './query-values.ts';
import { proxyProviderSchema, sdkProviderSchema, spanProcessorSchema } from './telemetry.schema.ts';

/**
 * Loaded with `node --import` by the API, controller and publisher. It does nothing unless an OTLP
 * endpoint or a metrics exporter is configured; the SDK then reads every other standard OTEL_* variable.
 */
const { env } = process;
// Compose passes unset variables through as empty strings, so empty means unset.
const isSet = (name: string) => Boolean(env[name]);
const setDefault = (name: string, value: string) => {
  if (!isSet(name)) {
    env[name] = value;
  }
};
const traces = isSet('OTEL_EXPORTER_OTLP_ENDPOINT') || isSet('OTEL_EXPORTER_OTLP_TRACES_ENDPOINT');
const metrics = isSet('OTEL_METRICS_EXPORTER') && env['OTEL_METRICS_EXPORTER'] !== 'none';

if (traces || metrics) {
  const processes: Record<string, string> = {
    'dist/main.js': 'malm-api',
    'controller/main.js': 'malm-execution-controller',
    'runtime/main.js': 'malm-report-publisher',
  };
  const entry = process.argv.find((arg) => arg.endsWith('main.js')) ?? '';
  const name = Object.entries(processes).find(([suffix]) => entry.endsWith(suffix))?.[1];
  if (name) {
    setDefault('OTEL_SERVICE_NAME', name);
  }
  // Later entries win, so an operator's own service.version still overrides this default.
  env['OTEL_RESOURCE_ATTRIBUTES'] = [
    `service.version=${serviceVersion}`,
    env['OTEL_RESOURCE_ATTRIBUTES'],
  ]
    .filter(Boolean)
    .join(',');
  setDefault('OTEL_TRACES_EXPORTER', traces ? 'otlp' : 'none');
  setDefault('OTEL_METRICS_EXPORTER', 'none');
  setDefault('OTEL_LOGS_EXPORTER', 'none');
  setDefault('OTEL_EXPORTER_PROMETHEUS_HOST', '127.0.0.1');

  register('@opentelemetry/instrumentation/hook.mjs', import.meta.url);
  const [
    { NodeSDK },
    { AggregationType },
    { HttpInstrumentation },
    { PgInstrumentation },
    { FastifyOtelInstrumentation },
  ] = await Promise.all([
    import('@opentelemetry/sdk-node'),
    import('@opentelemetry/sdk-metrics'),
    import('@opentelemetry/instrumentation-http'),
    import('@opentelemetry/instrumentation-pg'),
    import('@fastify/otel'),
  ]);
  new NodeSDK({
    // Keep only http.server.request.duration from the instrumentations; Malm's own series are the rest.
    views: ['http.client.*', 'db.client.*'].map((instrumentName) => ({
      instrumentName,
      aggregation: { type: AggregationType.DROP },
    })),
    instrumentations: [
      // A query can carry one-time values, such as an OAuth code: no span of an incoming request holds one.
      new HttpInstrumentation({ startIncomingSpanHook: () => ({ 'url.query': undefined }) }),
      new PgInstrumentation(),
      new FastifyOtelInstrumentation({
        registerOnInitialization: true,
        instrumentHooks: false,
        requestHook: (span, request) => {
          span.setAttribute('url.path', request.url.replace(/\?.*/su, ''));
        },
      }),
    ],
  }).start();
  const provider = proxyProviderSchema.parse(trace.getTracerProvider()).getDelegate();
  // No SDK provider when traces are off. An SDK that changed its inside stops the start instead.
  if (sdkProviderSchema.safeParse(provider).success) {
    spanProcessorSchema.parse(provider)._activeSpanProcessor.onEnding = removeQueryValues;
  }
}
