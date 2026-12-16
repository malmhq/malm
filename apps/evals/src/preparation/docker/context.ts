import { InvariantError } from '@malm/contracts';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { z } from 'zod';
import type { PreparationOptions } from '../prepare.schema.ts';
import type { preparationContextSchema } from './context.schema.ts';

const contexts = new AsyncLocalStorage<z.infer<typeof preparationContextSchema> | undefined>();
export const currentPreparationDocker = () => contexts.getStore();

export const withPreparationDocker = async <T>(
  preparation: PreparationOptions | undefined,
  run: () => Promise<T>,
) => {
  if (!preparation) {
    return contexts.run(undefined, run);
  }
  const cancellation = new AbortController();
  const context: z.infer<typeof preparationContextSchema> = {
    preparation,
    signal: cancellation.signal,
    state: 'open',
    pending: new Set(),
    queue: Promise.resolve(),
  };
  const stop = () => {
    cancellation.abort();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  const outcome = await (async () => {
    try {
      return { passed: true as const, value: await contexts.run(context, run) };
    } catch (error) {
      return {
        passed: false as const,
        error: error instanceof Error ? error : new Error('Preparation failed.', { cause: error }),
      };
    }
  })();
  context.state = 'closing';
  const unfinished = outcome.passed && context.pending.size > 0;
  try {
    cancellation.abort();
    await Promise.allSettled([...context.pending]);
    if (unfinished) {
      throw new InvariantError('Preparation returned before its pod operations completed.');
    }
  } finally {
    cancellation.abort();
    process.removeListener('SIGTERM', stop);
    process.removeListener('SIGINT', stop);
  }
  if (!outcome.passed) {
    throw outcome.error;
  }
  return outcome.value;
};
