import { expect, test } from 'vitest';
import { runSavedReviewers } from './parallel.ts';

type ReviewGate = {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
  readonly reject: (error: unknown) => void;
};

/** A review the test settles by hand, so ordering never depends on timing. */
const gate = (): ReviewGate => {
  const { promise, resolve, reject } = Promise.withResolvers<undefined>();
  return {
    promise,
    resolve: () => {
      resolve(undefined);
    },
    reject: (error: unknown) => {
      reject(error);
    },
  };
};

/** Drain every pending microtask chain without waiting on a timer. */
const drain = async () => {
  for (let turn = 0; turn < 4; turn += 1) {
    await Promise.resolve();
  }
};

const pending = (gates: Map<number, ReviewGate>, trial: number) => {
  const found = gates.get(trial);
  if (!found) {
    throw new Error(`trial ${String(trial)} never started a review`);
  }
  return found;
};

test('keeps at most concurrency reviews in flight', async () => {
  const gates = new Map<number, ReviewGate>();
  const started: number[] = [];
  let inFlight = 0;
  let peak = 0;

  const review = (trial: number) => {
    started.push(trial);
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    const reviewGate = gate();
    gates.set(trial, reviewGate);
    return reviewGate.promise.finally(() => {
      inFlight -= 1;
    });
  };

  const run = runSavedReviewers(
    [0, 1, 2, 3, 4],
    { concurrency: 2, signal: new AbortController().signal },
    review,
  );
  await drain();
  expect(started).toStrictEqual([0, 1]);
  expect(peak).toBe(2);

  for (const trial of [0, 1, 2, 3]) {
    pending(gates, trial).resolve();
    await drain();
    expect(peak).toBe(2);
  }
  expect(started).toStrictEqual([0, 1, 2, 3, 4]);

  pending(gates, 4).resolve();
  await expect(run).resolves.toBeUndefined();
  expect(inFlight).toBe(0);
});

test('reviews each trial once when concurrency exceeds the trials, and none for an empty list', async () => {
  const gates = new Map<number, ReviewGate>();
  const started: number[] = [];
  const review = (trial: number) => {
    started.push(trial);
    const reviewGate = gate();
    gates.set(trial, reviewGate);
    return reviewGate.promise;
  };

  const run = runSavedReviewers(
    [0, 1, 2],
    { concurrency: 8, signal: new AbortController().signal },
    review,
  );
  await drain();
  expect(started).toStrictEqual([0, 1, 2]);

  for (const trial of [0, 1, 2]) {
    pending(gates, trial).resolve();
  }
  await expect(run).resolves.toBeUndefined();
  expect(started).toStrictEqual([0, 1, 2]);

  const empty: number[] = [];
  const calls: number[] = [];
  const ignored = (trial: number) => {
    calls.push(trial);
    return Promise.resolve();
  };
  await expect(
    runSavedReviewers(empty, { concurrency: 4, signal: new AbortController().signal }, ignored),
  ).resolves.toBeUndefined();
  expect(calls).toStrictEqual([]);
});

test('an abort stops new trials and wins over a review failure', async () => {
  const gates = new Map<number, ReviewGate>();
  const started: number[] = [];
  const controller = new AbortController();
  const abortReason = new Error('cancelled');
  const reviewFailure = new Error('review failed');
  const review = (trial: number) => {
    started.push(trial);
    const reviewGate = gate();
    gates.set(trial, reviewGate);
    return reviewGate.promise;
  };

  const run = runSavedReviewers(
    [0, 1, 2, 3],
    { concurrency: 2, signal: controller.signal },
    review,
  );
  let settled = false;
  const outcome = run
    .then(
      () => 'resolved' as const,
      (error: unknown) => error,
    )
    .finally(() => {
      settled = true;
    });
  await drain();
  expect(started).toStrictEqual([0, 1]);

  controller.abort(abortReason);
  pending(gates, 0).reject(reviewFailure);
  await drain();
  expect(started).toStrictEqual([0, 1]);
  // The abort also waits for the in-flight review to finish.
  expect(settled).toBe(false);

  pending(gates, 1).resolve();
  await expect(outcome).resolves.toBe(abortReason);
  expect(started).toStrictEqual([0, 1]);
});

test('reviews every trial exactly once when none fail', async () => {
  const reviewed = new Map<number, number>();
  const review = (trial: number) => {
    reviewed.set(trial, (reviewed.get(trial) ?? 0) + 1);
    return Promise.resolve();
  };

  await expect(
    runSavedReviewers(
      [0, 1, 2, 3, 4],
      { concurrency: 3, signal: new AbortController().signal },
      review,
    ),
  ).resolves.toBeUndefined();
  expect([...reviewed.keys()]).toStrictEqual([0, 1, 2, 3, 4]);
  expect([...reviewed.values()]).toStrictEqual([1, 1, 1, 1, 1]);
});
