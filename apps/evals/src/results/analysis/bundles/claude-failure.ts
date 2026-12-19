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
 * rewardkit cuts Claude's stdout to 200 characters in its error, before the text that says what
 * went wrong. Its process log keeps the whole result, so rebuild the cause from there.
 * The original error is returned when it is not Claude's exit or no log holds a parsable failure.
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
