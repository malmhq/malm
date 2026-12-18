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
});
