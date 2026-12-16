import type { Tally } from './tallies.ts';

export interface MetricsState {
  requests: Map<string, number>;
  durations: Map<string, Tally>;
  outcomes: Map<string, number>;
  phases: Map<string, Tally>;
  /** Text already rendered by the operation and span-buffer collectors. */
  collected: string;
  exportFailure: { failedSpans: number; healthy: boolean };
}

const lines = <V>(entries: Map<string, V>, line: (labels: string, value: V) => string) =>
  [...entries].map(([labels, value]) => line(labels, value)).join('\n');

const renderHttp = (state: MetricsState) =>
  '# TYPE malm_http_requests_total counter\n' +
  lines(state.requests, (labels, value) => `malm_http_requests_total{${labels}} ${String(value)}`) +
  '\n' +
  (state.durations.size
    ? '# TYPE malm_http_request_duration_seconds summary\n' +
      lines(
        state.durations,
        (labels, value) =>
          `malm_http_request_duration_seconds_count{${labels}} ${String(value.count)}\n` +
          `malm_http_request_duration_seconds_sum{${labels}} ${String(value.seconds)}`,
      ) +
      '\n' +
      '# TYPE malm_http_request_outcomes_total counter\n' +
      lines(
        state.outcomes,
        (labels, value) => `malm_http_request_outcomes_total{${labels}} ${String(value)}`,
      ) +
      '\n'
    : '');

const renderPhases = (phases: Map<string, Tally>) =>
  '# TYPE malm_eval_phases_total counter\n' +
  lines(phases, (key, value) => `malm_eval_phases_total{${key}} ${String(value.count)}`) +
  '\n' +
  '# TYPE malm_eval_phase_duration_seconds summary\n' +
  lines(
    phases,
    (key, value) =>
      `malm_eval_phase_duration_seconds_count{${key}} ${String(value.count)}\nmalm_eval_phase_duration_seconds_sum{${key}} ${String(value.seconds)}`,
  ) +
  '\n';

const renderExportFailure = ({ failedSpans, healthy }: MetricsState['exportFailure']) =>
  failedSpans
    ? `# TYPE malm_telemetry_export_failed_spans_total counter\nmalm_telemetry_export_failed_spans_total ${String(failedSpans)}\n# TYPE malm_telemetry_export_healthy gauge\nmalm_telemetry_export_healthy ${healthy ? '1' : '0'}\n`
    : '';

export const renderMetrics = (state: MetricsState) =>
  renderHttp(state) +
  renderPhases(state.phases) +
  state.collected +
  renderExportFailure(state.exportFailure);
