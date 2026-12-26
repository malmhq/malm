import { expect, test, vi } from 'vitest';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { selectSavedReviews } from '../grading/review/select-reviews.ts';
import { executeReviews } from './review-saved-trials.ts';
import { createReviewFixture } from './review.fixture.ts';

const runtime = {
  image_id: 'controlled-backend',
  client_version: 'test',
  rewardkit_version: '0.2.3' as const,
};

test('cancellation preserves the first completed judgment and never launches pending reviews', async () => {
  const home = await mkdtemp(join(tmpdir(), 'review-cancel-'));
  vi.stubEnv('MALM_HOME', home);
  try {
    const fixture = await createReviewFixture(home);
    const selected = await selectSavedReviews(fixture.executionId, {
      codingAgent: 'claude',
      model: 'anthropic/fixture-model',
      config: { ...fixture.config, settings: { repetitions: 1, concurrency: 1 } },
    });
    const controller = new AbortController();
    let calls = 0;
    const result = await executeReviews(selected, {
      environment: { REVIEW_TEST_KEY: 'fixture-credential' },
      runtime,
      signal: controller.signal,
      onAttempt: (attempt) => {
        if (attempt.status === 'completed') {
          controller.abort();
        }
        return Promise.resolve();
      },
      execute: () => {
        calls++;
        return Promise.resolve({
          status: 'completed',
          output: JSON.stringify({
            expectation_id: 'invoice-status',
            grade: 'ungradable',
            explanation: 'Controlled unavailable evidence.',
            evidence: [{ source_id: 'task.json', pointer: null, line: 1 }],
            limitations: ['Controlled fixture gap.'],
          }),
          usage: {},
          logs: [],
          error: null,
        });
      },
    });
    expect({
      calls,
      status: result.status,
      states: result.attempts.map((attempt) => attempt.status),
    }).toStrictEqual({
      calls: 1,
      status: 'cancelled',
      states: ['completed', 'cancelled', 'cancelled', 'cancelled', 'cancelled', 'cancelled'],
    });
    expect((await readdir(fixture.directory)).includes('execution.lock')).toStrictEqual(false);
  } finally {
    vi.unstubAllEnvs();
    await rm(home, { recursive: true, force: true });
  }
});
