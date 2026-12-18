import { sql } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { openDatabase } from '../../database/connection.ts';
import {
  createSuiteDatabase,
  dbUrl,
} from '../../../../../tests/support/disposable-postgres.fixture.ts';
import { switchVisibility } from './service.ts';

const scope = {
  org: '40000000-0000-4000-8000-000000000001',
  execution: '40000000-0000-4000-8000-000000000002',
};

test.skipIf(!dbUrl)('the last switch request wins and private never creates a row', async () => {
  const suite = await createSuiteDatabase('publication-switch');
  const db = openDatabase(suite.url);
  try {
    await db.execute(
      sql.raw(`CREATE SCHEMA malm; CREATE TABLE malm.publications (
        org_id uuid NOT NULL, execution_id uuid NOT NULL, visibility text NOT NULL DEFAULT 'private',
        request_id uuid NOT NULL, copy_state text NOT NULL, requested_at timestamptz NOT NULL,
        PRIMARY KEY (org_id, execution_id))`),
    );
    const run = (visibility: 'public' | 'private') =>
      db.transaction((tx) => switchVisibility(tx, scope, visibility));
    expect(await run('private')).toStrictEqual({
      visibility: 'private',
      copy_state: null,
    });
    const first = await run('public');
    expect(first).toStrictEqual({ visibility: 'public', copy_state: 'pending' });
    const requestId = async () =>
      (await db.execute(sql`SELECT request_id FROM malm.publications`)).rows[0]?.['request_id'];
    const publicRequest = await requestId();
    expect(await run('private')).toStrictEqual({
      visibility: 'private',
      copy_state: 'pending',
    });
    expect(await requestId()).not.toBe(publicRequest);
    await Promise.all([run('public'), run('private'), run('public')]);
    const rows = (await db.execute(sql`SELECT count(*)::int AS n FROM malm.publications`)).rows;
    expect(rows[0]?.['n']).toBe(1);
  } finally {
    await db.$client.end();
    await suite.drop();
  }
});
