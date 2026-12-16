import type { Span } from '@opentelemetry/api';
import { SpanStatusCode } from '@opentelemetry/api';

export type Tally = { count: number; seconds: number };

type HttpRequest = { method: string; route: string; status: number };

type RequestObservation = { duration_ms: number; outcome: 'completed' | 'aborted' | 'timeout' };

export const bump = (tallies: Map<string, number>, key: string) =>
  tallies.set(key, (tallies.get(key) ?? 0) + 1);

export const addDuration = (tallies: Map<string, Tally>, key: string, seconds: number) => {
  const tally = tallies.get(key) ?? { count: 0, seconds: 0 };
  tally.count++;
  tally.seconds += seconds;
  tallies.set(key, tally);
};

export const createHttpTally = () => {
  const requests = new Map<string, number>();
  const durations = new Map<string, Tally>();
  const outcomes = new Map<string, number>();
  const record = (span: Span, request: HttpRequest, observation?: RequestObservation) => {
    const { method, route, status } = request;
    const key = `method="${method}",route="${route}",status="${String(status)}"`;
    bump(requests, key);
    span.setAttribute('http.response.status_code', status);
    if (observation) {
      addDuration(durations, key, observation.duration_ms / 1000);
      bump(outcomes, `method="${method}",route="${route}",outcome="${observation.outcome}"`);
      span.setAttribute('malm.http.outcome', observation.outcome);
    }
    if (status >= 500 || (observation && observation.outcome !== 'completed')) {
      span.setStatus({ code: SpanStatusCode.ERROR });
    }
    span.end();
  };
  return { requests, durations, outcomes, record };
};
