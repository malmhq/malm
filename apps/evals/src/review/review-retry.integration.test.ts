import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { selectSavedReviews } from '../grading/review/select-reviews.ts';
import { executeReviews } from './review-saved-trials.ts';
import { createReviewFixture, writeReviewFixtureJson } from './review.fixture.ts';

const runtime = {
  image_id: 'controlled-backend',
  client_version: 'test',
  rewardkit_version: '0.2.3' as const,
};

const reviewFor = (expectationId: string, line: number) => ({
  expectation_id: expectationId,
  grade: 'passed',
  explanation: 'Controlled response, not a semantic accuracy test.',
  evidence: [{ source_id: 'task.json', pointer: null, line }],
  limitations: [],
});

const submitted = (line: number) => reviewFor('invoice-status', line);

const trial = 'scenario-0-coding-agent-0-repeat-1';
const withFixture = async (
  run: (fixture: Awaited<ReturnType<typeof createReviewFixture>>) => Promise<void>,
) => {
  const home = await mkdtemp(join(tmpdir(), 'review-retry-'));
  vi.stubEnv('MALM_HOME', home);
  try {
    await run(await createReviewFixture(home));
  } finally {
    vi.unstubAllEnvs();
    await rm(home, { recursive: true, force: true });
  }
};

const environment = { REVIEW_TEST_KEY: 'fixture-credential' };
const selectTrial = (fixture: Parameters<Parameters<typeof withFixture>[0]>[0]) =>
  selectSavedReviews(fixture.executionId, {
    trials: [trial],
    codingAgent: 'claude',
    model: 'anthropic/fixture-model',
  });

test('one rejected citation is retried once with the valid line range, then accepted', async () => {
  await withFixture(async (fixture) => {
    const selected = await selectTrial(fixture);
    let calls = 0;
    const result = await executeReviews(selected, {
      environment,
      runtime,
      execute: () => {
        calls++;
        return Promise.resolve({
          status: 'completed' as const,
          output: JSON.stringify(submitted(calls === 1 ? 100000 : 1)),
          usage: { requests: 1 },
          logs: [],
          error: null,
        });
      },
    });
    expect({
      calls,
      status: result.status,
      attempts: result.attempts.map((attempt) => ({
        status: attempt.status,
        position: attempt.selection.position,
        previous: attempt.selection.previous_attempt_id !== null,
      })),
    }).toStrictEqual({
      calls: 2,
      status: 'completed',
      attempts: [
        { status: 'error', position: 0, previous: false },
        { status: 'completed', position: 0, previous: true },
      ],
    });
    const [first, second] = result.attempts;
    expect.assert(first && second);
    const taskLines = await readFile(
      join(
        fixture.directory,
        'judgments',
        second.trial_id,
        second.judgment_id,
        'evidence/task.json',
      ),
      'utf8',
    );
    const lines = taskLines.split(/\r?\n/u);
    if (lines.at(-1) === '') {
      lines.pop();
    }
    expect(second.selection).toStrictEqual({
      source: 'explicit',
      position: 0,
      previous_attempt_id: first.attempt_id,
      fallback_reason: `The cited line does not exist (task.json line 100000; that source has ${String(lines.length)} lines).`,
      retry: 'validation',
      reasoning_effort: null,
    });
    const prompt = await readFile(join(fixture.directory, second.path, '../prompt.md'), 'utf8');
    expect(prompt).toContain('Your previous answer was rejected');
    expect(prompt).toContain(`that source has ${String(lines.length)} lines`);
    expect(prompt).toContain('Cite only lines that exist.');
  });
});

test('a second rejected citation ends in error after exactly one retry', async () => {
  await withFixture(async (fixture) => {
    const selected = await selectTrial(fixture);
    let calls = 0;
    const result = await executeReviews(selected, {
      environment,
      runtime,
      execute: () => {
        calls++;
        return Promise.resolve({
          status: 'completed' as const,
          output: JSON.stringify(submitted(100000)),
          usage: { requests: 1 },
          logs: [],
          error: null,
        });
      },
    });
    expect({
      calls,
      status: result.status,
      attempts: result.attempts.map((attempt) => ({
        status: attempt.status,
        position: attempt.selection.position,
      })),
    }).toStrictEqual({
      calls: 2,
      status: 'error',
      attempts: [
        { status: 'error', position: 0 },
        { status: 'error', position: 0 },
      ],
    });
  });
});

test('a reviewer runtime failure is not retried', async () => {
  await withFixture(async (fixture) => {
    const selected = await selectTrial(fixture);
    let calls = 0;
    const result = await executeReviews(selected, {
      environment,
      runtime,
      execute: () => {
        calls++;
        return Promise.resolve({
          status: 'error' as const,
          output: '',
          usage: {},
          logs: [],
          error: 'Controlled model unavailable',
        });
      },
    });
    expect({
      calls,
      status: result.status,
      attempts: result.attempts.map((attempt) => attempt.status),
    }).toStrictEqual({ calls: 1, status: 'error', attempts: ['error'] });
  });
});

test('a shared session retries every rejected expectation with its own feedback', async () => {
  await withFixture(async (fixture) => {
    const scenario = fixture.run.config.scenarios[0];
    expect.assert(scenario);
    scenario.expectations?.push({
      id: 'invoice-format',
      text: 'The answer includes invoice IDs and amounts.',
    });
    await writeReviewFixtureJson(fixture.directory, 'execution.json', fixture.run);
    const selected = await selectTrial(fixture);
    const prompts: string[] = [];
    let calls = 0;
    const result = await executeReviews(selected, {
      environment,
      runtime,
      execute: async ({ prompt, submissions }) => {
        calls++;
        prompts.push(prompt);
        expect.assert(submissions);
        expect(submissions.count).toStrictEqual(2);
        const retry = calls === 2;
        await submissions.onSubmission(
          0,
          JSON.stringify(
            retry ? reviewFor('invoice-status', 1) : reviewFor('invoice-status', 100000),
          ),
        );
        await submissions.onSubmission(
          1,
          JSON.stringify(
            retry ? reviewFor('invoice-format', 1) : reviewFor('invoice-format', 100000),
          ),
        );
        return {
          status: 'completed' as const,
          output: JSON.stringify({ submitted: 2 }),
          usage: { requests: 1 },
          logs: [],
          error: null,
        };
      },
    });
    expect({
      calls,
      status: result.status,
      attempts: result.attempts.map((attempt) => ({
        id: attempt.expectation_id,
        status: attempt.status,
        position: attempt.selection.position,
        retry: attempt.selection.retry ?? null,
      })),
    }).toStrictEqual({
      calls: 2,
      status: 'completed',
      attempts: [
        { id: 'invoice-status', status: 'error', position: 0, retry: null },
        { id: 'invoice-format', status: 'error', position: 0, retry: null },
        { id: 'invoice-status', status: 'completed', position: 0, retry: 'validation' },
        { id: 'invoice-format', status: 'completed', position: 0, retry: 'validation' },
      ],
    });
    expect.assert(prompts[1]);
    expect(prompts[1].match(/"previous_rejection":/gu)).toHaveLength(2);
    expect(prompts[1]).toContain('your earlier submission for that expectation was rejected');
  });
});

test('a multi-expectation reviewer that quotes the plan login has it redacted from every submission', async () => {
  await withFixture(async (fixture) => {
    const scenario = fixture.run.config.scenarios[0];
    expect.assert(scenario);
    scenario.expectations?.push({ id: 'invoice-format', text: 'The answer includes amounts.' });
    await writeReviewFixtureJson(fixture.directory, 'execution.json', fixture.run);
    const accessToken = 'access-token-sentinel-' + 'a'.repeat(40);
    const planLogin = join(fixture.directory, 'auth.json');
    await writeFile(
      planLogin,
      JSON.stringify({ auth_mode: 'chatgpt', tokens: { access_token: accessToken } }),
    );
    const selected = await selectTrial(fixture);
    const quoting = (id: string) => ({
      ...reviewFor(id, 1),
      explanation: `The reviewer saw ${accessToken} in its sandbox.`,
    });
    const result = await executeReviews(selected, {
      environment,
      runtime,
      planLogin,
      execute: async ({ submissions }) => {
        expect.assert(submissions);
        await submissions.onSubmission(0, JSON.stringify(quoting('invoice-status')));
        await submissions.onSubmission(1, JSON.stringify(quoting('invoice-format')));
        return {
          status: 'completed' as const,
          output: JSON.stringify({ submitted: 2 }),
          usage: { requests: 1 },
          logs: [],
          error: null,
        };
      },
    });
    expect({
      status: result.status,
      leaked: JSON.stringify(result).includes(accessToken),
      redacted: JSON.stringify(result).includes('[REDACTED]'),
    }).toStrictEqual({ status: 'completed', leaked: false, redacted: true });
  });
});

test('a reviewer log that names the plan login has its token and account id redacted', async () => {
  await withFixture(async (fixture) => {
    const accessToken = 'access-token-sentinel-' + 'a'.repeat(40);
    const accountId = '00000000-0000-4000-8000-00000000acc7';
    const planLogin = join(fixture.directory, 'auth.json');
    await writeFile(
      planLogin,
      JSON.stringify({
        auth_mode: 'chatgpt',
        tokens: { access_token: accessToken, account_id: accountId },
      }),
    );
    await executeReviews(await selectTrial(fixture), {
      environment,
      runtime,
      planLogin,
      execute: () =>
        Promise.resolve({
          status: 'completed' as const,
          output: JSON.stringify(submitted(1)),
          usage: {},
          logs: [`request account ${accountId} bearer ${accessToken} sent`],
          error: null,
        }),
    });
    const files = await readdir(fixture.directory, { recursive: true });
    const logs = await Promise.all(
      files
        .filter((path) => path.endsWith('reviewer.log'))
        .map((path) => readFile(join(fixture.directory, path), 'utf8')),
    );
    expect(logs).toStrictEqual(['request account [REDACTED] bearer [REDACTED] sent']);
  });
});
