import { readFileSync } from 'node:fs';
import { pino, type LoggerOptions } from 'pino';
import { parseJson } from '@malm/contracts';
import { packageVersionSchema } from './logger.schema.ts';

const severities: Record<string, string> = {
  trace: 'DEBUG',
  debug: 'DEBUG',
  info: 'INFO',
  warn: 'WARN',
  error: 'ERROR',
  fatal: 'FATAL',
};

// Every process runs with its own package.json (the app or the image artifact) as the working directory.
const serviceVersion = () => {
  try {
    return packageVersionSchema.parse(parseJson(readFileSync('package.json', 'utf8'))).version;
  } catch {
    return 'unknown';
  }
};

/** Pino options for the one log shape: timestamp, severity, service_name, service_version, then the event's fields. */
export const loggerOptions = (serviceName: string): LoggerOptions => ({
  base: { service_name: serviceName, service_version: serviceVersion() },
  timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
  formatters: { level: (label) => ({ severity: severities[label] ?? 'INFO' }) },
});

export const createLogger = (serviceName: string) => pino(loggerOptions(serviceName));

/** One logger per server process. */
export const apiLoggerOptions = loggerOptions('malm-api');
export const controllerLogger = createLogger('malm-execution-controller');
export const publisherLogger = createLogger('malm-report-publisher');
