import { metrics } from '@opentelemetry/api';

/** Instruments are no-ops until the OpenTelemetry SDK is started with a metrics exporter. */
export const meter = metrics.getMeter('malm');

export const dependencyOperationDuration = meter.createHistogram(
  'malm.dependency.operation.duration',
  {
    unit: 's',
    description: 'Storage operation duration by operation and outcome.',
    advice: { explicitBucketBoundaries: [0.01, 0.05, 0.1, 0.5, 1, 5, 10, 30, 60] },
  },
);

export const controllerPhaseDuration = meter.createHistogram('malm.controller.phase.duration', {
  unit: 's',
  description: 'Controller phase duration by phase and outcome.',
  advice: { explicitBucketBoundaries: [0.1, 0.5, 1, 5, 10, 30, 60, 120, 300, 900] },
});
