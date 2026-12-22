import { parseJson } from '@malm/contracts';
import { claudeFailureSchema } from './claude-failure.schema.ts';

const parseLine = (line: string | undefined) => {
  try {
    return claudeFailureSchema.safeParse(parseJson(line ?? ''));
  } catch {
    return null;
  }
};

const exitPrefix = /^(Agent CLI 'claude' exited with code \d+): /;

/**
 * rewardkit cuts Claude's stdout to 200 characters, before the cause. Rebuild it from the
 * process log, which keeps the whole result; else return the error.
 */
export const readableCause = (error: string | null | undefined, logs: string[]) => {
  const prefix = exitPrefix.exec(error ?? '')?.[1];
  if (!prefix) {
    return error;
  }
  for (const log of logs) {
    const line = /^stdout:\n([^\n]*)/.exec(log)?.[1];
    const parsed = parseLine(line);
    if (parsed?.success) {
      const { result, subtype, stop_reason, num_turns } = parsed.data;
      const details = Object.entries({ subtype, stop_reason, num_turns })
        .filter(([, value]) => value !== undefined && value !== null)
        .map(([key, value]) => `${key}: ${String(value)}`);
      return `${prefix}: ${[result, `(${details.join(', ')})`].filter(Boolean).join(' ')}`;
    }
  }
  return error;
};
