import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { selectSavedReviews } from '../grading/review/select-reviews.ts';
import { executeReviews } from './review-saved-trials.ts';
import { createReviewFixture } from './review.fixture.ts';

const runtime = {
  image_id: 'sha256:test',
  client_version: 'test',
  rewardkit_version: '0.2.3' as const,
};
const trial = 'scenario-0-coding-agent-0-repeat-1';

test('pinned overrides and cancellation stop the chain', async () => {
  const home = await mkdtemp(join(tmpdir(), 'review-stop-routing-'));
  vi.stubEnv('MALM_HOME', home);
  try {
    const fixture = await createReviewFixture(home);
    for (const mode of ['explicit', 'cancelled'] as const) {
      const controller = new AbortController();
      const selected = await selectSavedReviews(fixture.executionId, {
        trials: [trial],
        ...(mode === 'explicit'
          ? { codingAgent: 'claude', model: 'anthropic/custom-review-model' }
          : {}),
      });
      let calls = 0;
      const result = await executeReviews(selected, {
        runtime,
        signal: controller.signal,
        environment: { REVIEW_TEST_KEY: 'private-key' },
        execute: () =>
          Promise.resolve().then(() => {
            calls++;
            if (mode === 'cancelled') {
              controller.abort();
            }
            return {
              status: 'error',
              output: '',
              usage: {},
              logs: [],
              error: 'Controlled technical error',
            };
          }),
      });
      expect(calls).toStrictEqual(1);
      expect(result.attempts.length).toStrictEqual(1);
      expect(result.status).toStrictEqual(mode === 'cancelled' ? 'cancelled' : 'error');
      if (mode === 'explicit') {
        expect(result.attempts[0]?.reviewer.model).toStrictEqual('anthropic/custom-review-model');
      }
    }
  } finally {
    vi.unstubAllEnvs();
    await rm(home, { recursive: true, force: true });
  }
});
