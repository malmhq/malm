import type { Tally } from './tallies.ts';

export interface MetricsState {
  requests: Map<string, number>;
  durations: Map<string, Tally>;
  /** Text already rendered by the operation collector. */
  collected: string;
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
      '\n'
    : '');

export const renderMetrics = (state: MetricsState) => renderHttp(state) + state.collected;
