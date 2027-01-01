import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { dbUrl, runCli } from '../../support/disposable-postgres.fixture.ts';
import { usePublicationServer } from './publication.fixture.ts';
import { publishOutputSchema } from './publish-output.schema.ts';

describe.skipIf(!dbUrl)('publication flows on disposable PostgreSQL', () => {
  const flow = usePublicationServer();

  test('publish says who can read the run, how to undo it and why show still says private', async () => {
    const run = await flow.newExecution();
    const { executionId } = run.run;
    const home = await mkdtemp(path.join(tmpdir(), 'malm-publish-'));
    const cli = async (args: string[]) => {
      const env = { PATH: process.env['PATH'], HOME: home, MALM_HOME: home, MALM_API_KEY: run.key };
      const result = await runCli(flow.server().origin, args, { env });
      expect(result.code, result.stdout || result.stderr).toBe(0);
      return publishOutputSchema.parse(JSON.parse(result.stdout));
    };
    try {
      const malm = `malm --api-origin ${flow.server().origin} --profile default --allow-loopback-http`;
      const published = await cli(['execution', 'publish', executionId, '--yes']);
      expect(published.next).toBe(
        `Anyone with the address can read this run’s results and traces without signing in. To make it private again, run ${malm} execution unpublish ${executionId}. The address works once the copy is ready; until then ${malm} execution show ${executionId} reports the run as private.`,
      );
      expect((await cli(['execution', 'show', executionId])).data.visibility).toBe('private');
      expect((await run.get('results')).status).toBe(404);
      expect(await flow.publish()).toStrictEqual({ copied: 1, failed: 0 });
      expect((await cli(['execution', 'show', executionId])).data.visibility).toBe('public');
      expect((await run.get('results')).status).toBe(200);
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });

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
