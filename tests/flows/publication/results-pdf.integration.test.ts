import { mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import { apiErrorResponseSchema, parseJson } from '@malm/contracts';
import { executionResultsResponseSchema } from '@malm/eval-contracts';
import { drawingLimits } from '../../../apps/api/src/evals/results/pdf/serve/draw.ts';
import { dbUrl, runCli } from '../../support/disposable-postgres.fixture.ts';
import { privateBucket, usePublicationServer } from './publication.fixture.ts';
import { readPdf, seedAnalysis } from './results-pdf.fixture.ts';

const webOrigin = 'https://app.example.test';

const failedReview = (explanation: string) => [
  { expectation_id: 'names-the-flag', grade: 'failed' as const, explanation },
];
const fail = (trial: Record<string, unknown>) => ({ ...trial, result: 'failed' });
const pass = (trial: Record<string, unknown>) => ({
  ...trial,
  result: 'passed',
  grade_status: 'available',
});

const errorOf = async (response: Response) => {
  const { error } = apiErrorResponseSchema.parse(await response.json());
  return { status: response.status, code: error.code, retryable: error.retryable };
};
const noResults = { status: 404, code: 'EXECUTION_RESULTS_NOT_FOUND', retryable: false };

describe.skipIf(!dbUrl)('the results of a run as a file', () => {
  const { server, newExecution, publish } = usePublicationServer({ webOrigin });
  const analysisOf = (run: Awaited<ReturnType<typeof newExecution>>['run']) =>
    seedAnalysis({
      admin: server().admin,
      store: server().s3.store,
      bucket: privateBucket,
      run,
    });

  test('json is the same answer as without a format, named as a file', async () => {
    const { memberGet } = await newExecution();
    const plain = await memberGet('results');
    const file = await memberGet('results?format=json');

    expect(plain.headers.get('content-disposition')).toBeNull();
    expect(file.headers.get('content-disposition')).toBe('attachment; filename="results.json"');
    expect(file.headers.get('etag')).toBe(plain.headers.get('etag'));
    expect(await file.text()).toBe(await plain.text());
  });

  test('the PDF has the counts, the failures and the analysis of the JSON answer', async () => {
    const { run, memberGet } = await newExecution({
      reviews: failedReview('It never ran `demo --help`.'),
      adjustTrial: (trial, index) => (index === 0 ? fail(trial) : pass(trial)),
    });
    await analysisOf(run);
    const json = executionResultsResponseSchema.parse(
      parseJson(await (await memberGet('results')).text()),
    );
    const response = await memberGet('results?format=pdf');

    expect({
      status: response.status,
      type: response.headers.get('content-type'),
      disposition: response.headers.get('content-disposition'),
      cache: response.headers.get('cache-control'),
    }).toStrictEqual({
      status: 200,
      type: 'application/pdf',
      disposition: 'attachment; filename="report.pdf"',
      cache: 'private, no-cache',
    });
    const { text, links } = await readPdf(response);
    const { summary, cells, scenarios } = json.execution;
    expect(text).toContain(`${String(summary.passed)}/${String(summary.total)}`);
    for (const cell of cells) {
      expect(text).toContain(`${String(cell.trials_passed)}/${String(cell.trials_total)}`);
    }
    for (const scenario of scenarios) {
      expect(text).toContain(scenario.id);
    }
    expect(text).toContain('What we found');
    // Inline code in a title is drawn as code, without its backticks.
    expect(text).toContain('Agents guess the --name flag');
    expect(text).toContain('Name --name in the error');
    expect(text).toContain('Say which flag is missing.');
    expect(text).not.toContain('From an earlier result');
    expect(text).toContain('Names the flag');
    // The command is its own run of monospace text, so the reader sets it apart.
    expect(text).toContain('It never ran demo --help');
    expect(text).not.toContain('No verdict');
    // A reason printed in full needs no link.
    expect(links).toStrictEqual([]);
  });

  test('a run with no analysis and no failures has neither section', async () => {
    const { memberGet } = await newExecution({ adjustTrial: pass });
    const { text } = await readPdf(await memberGet('results?format=pdf'));

    expect(text).toContain('Results');
    expect(text).not.toContain('What we found');
    expect(text).not.toContain('Failures');
    expect(text).not.toContain('No verdict');
  });

  test('an analysis that cannot be read leaves its section out', async () => {
    const { run, memberGet } = await newExecution();
    await analysisOf(run);
    // Its saved output no longer matches the stored file.
    await server().admin.execute(sql`UPDATE malm.analyses
      SET output=jsonb_set(output,'{bytes}','1'::jsonb) WHERE execution_id=${run.executionId}::uuid`);
    const response = await memberGet('results?format=pdf');

    expect(response.status).toBe(200);
    expect((await readPdf(response)).text).not.toContain('What we found');
  });

  test('never-run and ungradable trials are not failures', async () => {
    const { memberGet } = await newExecution({
      reviews: failedReview('Recorded before the trial was reviewed.'),
      neverStarted: 1,
      adjustTrial: (trial, index) => (index === 0 ? { ...trial, result: 'ungradable' } : trial),
    });
    const { text, links } = await readPdf(await memberGet('results?format=pdf'));

    expect(text).toContain('Not run');
    expect(text).toContain('No verdict');
    expect(text).not.toContain('Failures');
    expect(text).not.toContain('Recorded before');
    expect(links).toHaveLength(2);
  });

  test('a crashed trial says so in one sentence, without its raw error', async () => {
    const { memberGet } = await newExecution({
      reviews: failedReview('TypeError: boom at /srv/agent/main.js:1:1'),
      adjustTrial: (trial) => ({ ...fail(trial), execution_status: 'failed' }),
    });
    const { text } = await readPdf(await memberGet('results?format=pdf'));

    expect(text).toContain('The trial did not finish.');
    expect(text).not.toContain('TypeError');
  });

  test('long and non-Latin reasons stay on the page, the longest cut with a link', async () => {
    const odd = 'Tiếng Việt, Кириллица print; 中文 does not. ';
    const extreme = 'The agent answered without naming the flag. '.repeat(60);
    const { run, memberGet } = await newExecution({
      reviews: Array.from({ length: 8 }, (_, index) => ({
        expectation_id: `check-${String(index)}`,
        grade: 'failed' as const,
        explanation: index % 2 ? `${odd}${'x'.repeat(300)}` : extreme,
      })),
      adjustTrial: fail,
    });
    const { text, pages, links } = await readPdf(await memberGet('results?format=pdf'));

    // The reader puts spaces around Vietnamese letters.
    expect(text).toContain('Кириллица print; □□ does not.');
    expect(text).not.toContain('中');
    expect(links).toContain(
      `${webOrigin}/executions/${run.executionId}/trials/${String(run.trialIds[0])}`,
    );
    expect(pages.length).toBeGreaterThan(3);
    // Nothing but the footer is drawn in the bottom margin.
    for (const [index, page] of pages.entries()) {
      const low = page.filter((item) => item.y < 50).map((item) => item.text);
      expect(low.join(' ')).toContain(`Page ${String(index + 1)} of ${String(pages.length)}`);
      expect(low.join(' ')).not.toContain('agent answered');
    }
  });

  test('only a member gets the PDF, also when the run is public', async () => {
    const { get, memberGet, setVisibility, run } = await newExecution();
    const other = await newExecution();
    const fromOtherOrg = () =>
      other.memberGet(`../../../${run.orgId}/executions/${run.executionId}/results?format=pdf`);

    expect(await errorOf(await get('results?format=pdf'))).toStrictEqual(noResults);
    expect(await errorOf(await fromOtherOrg())).toStrictEqual(noResults);
    expect((await setVisibility('public')).status).toBe(200);
    await publish();
    expect((await get('results')).status).toBe(200);
    expect(await errorOf(await get('results?format=pdf'))).toStrictEqual(noResults);
    expect(await errorOf(await fromOtherOrg())).toStrictEqual(noResults);
    expect((await memberGet('results?format=pdf')).status).toBe(200);
  });

  test('a run without stored results is the usual 404', async () => {
    const { memberGet } = await newExecution({ withResults: false });

    expect(await errorOf(await memberGet('results?format=pdf'))).toStrictEqual(noResults);
  });

  test('drawings beyond the queue are refused with a retryable error', async () => {
    const { memberGet } = await newExecution();
    const responses = await Promise.all(
      Array.from({ length: 9 }, () => memberGet('results?format=pdf')),
    );
    const refused = await Promise.all(
      responses.filter((response) => response.status !== 200).map(errorOf),
    );

    expect(responses.filter((response) => response.status === 200).length).toBeGreaterThanOrEqual(
      5,
    );
    expect(refused.length).toBeGreaterThan(0);
    expect(new Set(refused.map((error) => JSON.stringify(error)))).toStrictEqual(
      new Set([JSON.stringify({ status: 503, code: 'PDF_BUSY', retryable: true })]),
    );
  });

  test.each([
    ['memory', { memoryMb: 16 }],
    ['time', { timeoutMs: 1 }],
  ])('a drawing out of %s says so, and the API answers the next request', async (_, limit) => {
    const { memberGet } = await newExecution();
    const limits = { ...drawingLimits };
    try {
      Object.assign(drawingLimits, limit);
      const refused = await memberGet('results?format=pdf');

      expect(await errorOf(refused)).toStrictEqual({
        status: 422,
        code: 'PDF_TIMEOUT',
        retryable: false,
      });
    } finally {
      Object.assign(drawingLimits, limits);
    }
    expect((await memberGet('results?format=pdf')).status).toBe(200);
  });

  test('malm execution download --pdf saves the report, or shows why it cannot', async () => {
    const { run, key } = await newExecution({ reviews: failedReview('It never ran.') });
    const home = await realpath(await mkdtemp(join(tmpdir(), 'malm-pdf-cli-')));
    const download = (output: string) =>
      runCli(
        server().origin,
        ['execution', 'download', run.executionId, '--output', join(home, output), '--pdf'],
        { env: { PATH: process.env['PATH'], HOME: home, MALM_API_KEY: key } },
      );
    const limits = { ...drawingLimits };
    try {
      Object.assign(drawingLimits, { memoryMb: 16 });
      const refused = await download('refused');
      expect(parseJson(refused.stdout)).toMatchObject({
        ok: false,
        error: {
          code: 'PDF_TIMEOUT',
          message: 'This run is too large for a PDF. Download the JSON instead.',
        },
      });
      await expect(stat(join(home, 'refused'))).rejects.toThrow('ENOENT');

      Object.assign(drawingLimits, limits);
      const saved = await download('saved');
      expect(parseJson(saved.stdout)).toMatchObject({
        ok: true,
        data: { pdf_path: join(home, 'saved', 'report.pdf'), complete: true },
      });
      const bytes = await readFile(join(home, 'saved', 'report.pdf'));
      expect(bytes.subarray(0, 4).toString()).toBe('%PDF');
    } finally {
      Object.assign(drawingLimits, limits);
      await rm(home, { recursive: true, force: true });
    }
  });
});
