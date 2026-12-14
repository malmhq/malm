import { expect, test } from 'vitest';
import { eq } from 'drizzle-orm';
import { v4 as uuid } from 'uuid';
import { secretMetadataSchema } from '@malm/contracts';
import { secrets } from '../../apps/api/src/evals/database/tables/secrets.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  useSecretSuite,
  orgA,
  destinations,
  auth,
  token,
  headers,
  fixture,
} from './secret-suite.fixture.ts';

useSecretSuite();

test.skipIf(!dbUrl)('a disabled secret frees its slot and its name', async () => {
  const { db, servers } = fixture();
  const path = `/v1/orgs/${orgA}/secrets`;
  await db.delete(secrets).where(eq(secrets.org_id, orgA));
  const create = (name: string, id = uuid()) =>
    servers.publicApi.inject({
      method: 'POST',
      url: path,
      headers,
      payload: { id, name, use: 'trial', auth, destinations, value: token },
    });
  try {
    const first = await create('reused-name');
    expect(first.statusCode).toBe(201);
    const firstId = secretMetadataSchema.parse(first.json()).id;
    // 63 disabled rows keep their redaction history without holding a slot.
    await db.insert(secrets).values(
      Array.from({ length: 63 }, (_, index) => ({
        id: uuid(),
        org_id: orgA,
        name: `disabled-${String(index)}`,
        use: 'trial' as const,
        kind: 'static' as const,
        auth,
        destinations,
        encrypted_token: 'synthetic-disabled-row',
        key_id: 'test',
        status: 'disabled' as const,
      })),
    );

    const added = await create('new-slot');
    expect(added.statusCode).toBe(201);

    const disabled = await servers.publicApi.inject({
      method: 'DELETE',
      url: `${path}/${firstId}`,
      headers,
      payload: { expected_revision: 1 },
    });
    expect(disabled.statusCode).toBe(200);
    const reused = await create('reused-name');
    expect(reused.statusCode).toBe(201);

    // The first row is still disabled history; reviving it would duplicate the
    // name the new active row now holds.
    const revived = await servers.publicApi.inject({
      method: 'PUT',
      url: `${path}/${firstId}`,
      headers,
      payload: { expected_revision: 2, value: token },
    });
    expect(revived.statusCode).toBe(409);
    expect(revived.json()).toMatchObject({ error: { code: 'SECRET_EXISTS' } });
  } finally {
    await db.delete(secrets).where(eq(secrets.org_id, orgA));
  }
});
