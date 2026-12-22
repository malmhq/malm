import { describe, expect, test } from 'vitest';
import { apiErrorResponseSchema } from '@malm/contracts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { storedView, usePublicationServer, withoutChecks } from './publication.fixture.ts';

describe.skipIf(!dbUrl)('publication flows on disposable PostgreSQL', () => {
  const flow = usePublicationServer();

  test('a public read carries a private, no-cache policy and an ETag that answers 304', async () => {
    const run = await flow.newExecution();
    expect((await run.setVisibility('public')).status).toBe(200);
    expect(await flow.publish()).toStrictEqual({ copied: 1, failed: 0 });

    const first = await run.get('results');
    expect(first.status).toBe(200);
    expect(first.headers.get('cache-control')).toBe('private, no-cache');
    const etag = first.headers.get('etag');
    expect.assert(etag);
    const again = await run.get('results', { 'if-none-match': etag });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe('');
  });

  test('a run not marked cleaned is refused at once and nothing is recorded or copied', async () => {
    const run = await flow.newExecution({ redactionChecked: false });
    const refused = await run.setVisibility('public');
    expect(refused.status).toBe(409);
    const body = apiErrorResponseSchema.parse(await refused.json());
    expect(body).toStrictEqual({
      error: {
        code: 'EXECUTION_REDACTION_UNCHECKED',
        message: 'The run has not passed the redaction check, so it cannot be made public.',
        retryable: false,
        request_id: body.error.request_id,
        hint: 'Wait until the run and any regrade have finished and its report is rendered, which runs the redaction check, then try again.',
      },
    });
    expect(await flow.publications(run.run.executionId)).toStrictEqual([]);
    expect(await flow.publish()).toStrictEqual({ copied: 0, failed: 0 });
    expect((await run.get('results')).status).toBe(404);
  });

  test('a regrade changes the public copy only when the run is published again', async () => {
    const run = await flow.newExecution();
    const before = await (await run.memberGet('results')).json();
    expect((await run.setVisibility('public')).status).toBe(200);
    expect(await flow.publish()).toStrictEqual({ copied: 1, failed: 0 });
    expect(await (await run.get('results')).json()).toStrictEqual(withoutChecks(before));

    await run.run.regrade();
    const after = await (await run.memberGet('results')).json();
    expect(after).not.toStrictEqual(before);
    expect(await (await run.get('results')).json()).toStrictEqual(withoutChecks(before));

    expect((await run.setVisibility('public')).status).toBe(200);
    expect(await flow.publish()).toStrictEqual({ copied: 1, failed: 0 });
    expect(await (await run.get('results')).json()).toStrictEqual(withoutChecks(after));
    expect(await (await run.memberGet('results')).json()).toStrictEqual(after);
  });

  test('a member downloads every stored file with the bytes the manifest names', async () => {
    const run = await flow.newExecution();
    const results: unknown = await (await run.memberGet('results')).json();
    const report = await run.memberGet('artifacts/0');
    expect(report.status).toBe(200);
    const html = await report.text();
    expect(html).toContain('<!doctype html>');
    expect(html).toContain(run.run.executionId);
    const stored = await run.memberGet('artifacts/1');
    expect(stored.status).toBe(200);
    expect(await stored.json()).toStrictEqual(storedView(results));
  });

  test('a run with no stored results cannot be made public', async () => {
    const run = await flow.newExecution({ withResults: false });
    const refused = await run.setVisibility('public');
    expect(refused.status).toBe(404);
    expect(apiErrorResponseSchema.parse(await refused.json()).error.code).toBe(
      'EXECUTION_RESULTS_NOT_FOUND',
    );
    expect(await flow.publications(run.run.executionId)).toStrictEqual([]);
  });
});
