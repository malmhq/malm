import { isSpanContextValid, type Span } from '@opentelemetry/api';
import { pino, type LoggerOptions } from 'pino';

/** The release version, set by the bundle build; unset when running from source. */
declare const MALM_VERSION: string | undefined;
/** The commit of an image build; empty when the build was not told one. */
declare const MALM_COMMIT: string | undefined;

const severities: Record<string, string> = {
  trace: 'DEBUG',
  debug: 'DEBUG',
  info: 'INFO',
  warn: 'WARN',
  error: 'ERROR',
  fatal: 'FATAL',
};

export const serviceVersion = typeof MALM_VERSION === 'undefined' ? 'development' : MALM_VERSION;
const serviceCommit = typeof MALM_COMMIT === 'undefined' ? '' : MALM_COMMIT;

/** Pino options for the one log shape: timestamp, severity, service_name, service_version, then the event's fields. */
export const loggerOptions = (serviceName: string): LoggerOptions => ({
  base: {
    service_name: serviceName,
    service_version: serviceVersion,
    ...(serviceCommit ? { service_commit: serviceCommit } : {}),
  },
  timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
  formatters: { level: (label) => ({ severity: severities[label] ?? 'INFO' }) },
});

export const createLogger = (serviceName: string) => pino(loggerOptions(serviceName));

/** One logger per server process. */
export const apiLoggerOptions = loggerOptions('malm-api');
export const apiLogger = pino(apiLoggerOptions);
export const controllerLogger = createLogger('malm-execution-controller');
export const publisherLogger = createLogger('malm-report-publisher');

/** `trace_id` and `span_id` for a log line, only when the span belongs to a real trace. */
export const traceFields = (span?: Span) => {
  const context = span?.spanContext();
  return context && isSpanContextValid(context)
    ? { trace_id: context.traceId, span_id: context.spanId }
    : {};
};
