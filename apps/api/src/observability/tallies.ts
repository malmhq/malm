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
  const record = (request: HttpRequest, observation?: RequestObservation) => {
    const { method, route, status } = request;
    const key = `method="${method}",route="${route}",status="${String(status)}"`;
    bump(requests, key);
    if (observation) {
      addDuration(durations, key, observation.duration_ms / 1000);
    }
  };
  return { requests, durations, record };
};
