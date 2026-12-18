import { describe, expect, test } from 'vitest';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { usePublicationServer } from './publication.fixture.ts';

describe.skipIf(!dbUrl)('publication flows on disposable PostgreSQL', () => {
  const flow = usePublicationServer();

  test('unpublishing hides the run at once and publishing again restores it', async () => {
    const run = await flow.newExecution();
    expect((await run.setVisibility('public')).status).toBe(200);
    expect(await flow.publish()).toStrictEqual({ copied: 1, failed: 0 });
    expect((await run.get('results')).status).toBe(200);

    expect((await run.setVisibility('private')).status).toBe(200);
    const hidden = await run.get('results');
    expect(hidden.status).toBe(404);
    expect((await run.memberGet('results')).status).toBe(200);

    expect((await run.setVisibility('public')).status).toBe(200);
    expect(await flow.publish()).toStrictEqual({ copied: 1, failed: 0 });
    expect((await run.get('results')).status).toBe(200);
  });

  test('an unpublish that comes after a publish request wins before any copy is made', async () => {
    const run = await flow.newExecution();
    expect((await run.setVisibility('public')).status).toBe(200);
    const unpublished = await run.setVisibility('private');
    expect(unpublished.status).toBe(200);
    expect(await unpublished.json()).toStrictEqual({ visibility: 'private', copy_state: null });
    expect(await flow.publish()).toStrictEqual({ copied: 0, failed: 0 });
    expect((await run.get('results')).status).toBe(404);
    expect((await run.memberGet('results')).status).toBe(200);
  });

  test('an unpublish that arrives while the copy is running wins', async () => {
    const run = await flow.newExecution();
    expect((await run.setVisibility('public')).status).toBe(200);
    const copying = flow.publishHeld();
    await copying.reached;
    const unpublished = await run.setVisibility('private');
    copying.release();
    await copying.result;
    expect(unpublished.status).toBe(200);
    expect(await unpublished.json()).toStrictEqual({ visibility: 'private', copy_state: null });
    expect(
      (await flow.publications(run.run.executionId)).map((row) => row['visibility']),
    ).toStrictEqual(['private']);
    expect((await run.get('results')).status).toBe(404);
    expect((await run.memberGet('results')).status).toBe(200);
  });

  test('a publish that arrives after an unpublish during a copy wins', async () => {
    const run = await flow.newExecution();
    expect((await run.setVisibility('public')).status).toBe(200);
    const copying = flow.publishHeld();
    await copying.reached;
    expect(await (await run.setVisibility('private')).json()).toStrictEqual({
      visibility: 'private',
      copy_state: null,
    });
    const published = await run.setVisibility('public');
    copying.release();
    await copying.result;
    expect(published.status).toBe(200);
    expect(await published.json()).toStrictEqual({ visibility: 'public', copy_state: 'pending' });
    expect(await flow.publish()).toStrictEqual({ copied: 1, failed: 0 });
    expect(await flow.publications(run.run.executionId)).toStrictEqual([
      { visibility: 'public', copy_state: 'copied' },
    ]);
    expect((await run.get('results')).status).toBe(200);
  });
});
