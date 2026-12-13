/** Run each trial on a free slot; the first failure stops the rest from starting. */
export const runSavedReviewers = async <Trial>(
  trials: readonly Trial[],
  { concurrency, signal }: { concurrency: number; signal: AbortSignal },
  review: (trial: Trial) => Promise<void>,
) => {
  const pending = trials.values();
  const failures: unknown[] = [];
  let failed = false;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, trials.length) }, async () => {
      while (!failed && !signal.aborted) {
        const next = pending.next();
        if (next.done) {
          return;
        }
        const trial = next.value;
        try {
          await review(trial);
        } catch (error) {
          failed = true;
          failures.push(error);
        }
      }
    }),
  );
  signal.throwIfAborted();
  if (failures.length) {
    throw failures[0];
  }
};
