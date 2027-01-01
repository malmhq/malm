import { expect, test } from 'vitest';
import { eq } from 'drizzle-orm';
import { v4 as uuid } from 'uuid';
import { ApiError, secretCreateSchema } from '@malm/contracts';
import { inOrganization, inOrganizationWrite } from '../../apps/api/src/database/client.ts';
import { secrets } from '../../apps/api/src/evals/database/tables/secrets.ts';
import { readCredentialsPayload } from '../../apps/api/src/secrets/encryption.ts';
import { OAuthTransportError } from '../../apps/api/src/secrets/oauth-errors.ts';
import { secretOAuth } from '../../apps/api/src/secrets/oauth.ts';
import { createSecret, readSecret } from '../../apps/api/src/secrets/service.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  cipher,
  destinations,
  fixture,
  orgA,
  tenantFor,
  useSecretSuite,
} from './secret-suite.fixture.ts';

useSecretSuite();

const issuer = 'https://issuer.example.com';
const principal = { actor: { kind: 'api-key' as const, id: 'synthetic-a' }, org_id: orgA };

/** A started device sign-in whose token endpoint answers each poll with the next reply. */
const startedDevice = async (replies: Array<() => Response>) => {
  const { runtime } = fixture();
  const id = uuid();
  const input = secretCreateSchema.parse({
    id,
    name: `oauth-${id}`,
    use: 'trial',
    destinations,
    auth: { type: 'oauth2', issuer, client_id: 'public-client', flow: 'device_code', scopes: [] },
  });
  const service = secretOAuth(cipher, undefined, async (url, options) => {
    await Promise.resolve();
    if (options.method === 'GET') {
      return Response.json({
        issuer,
        token_endpoint: `${issuer}/token`,
        device_authorization_endpoint: `${issuer}/device`,
      });
    }
    if (url.endsWith('/device')) {
      return Response.json({
        device_code: 'synthetic-device-secret',
        user_code: 'DISPLAY-CODE',
        verification_uri: `${issuer}/activate`,
        expires_in: 600,
        interval: 1,
      });
    }
    const reply = replies.shift();
    expect.assert(reply);
    return reply();
  });
  const write = tenantFor(runtime, principal);
  const row = () => inOrganization(runtime, principal, (tx) => readSecret(tx, orgA, id));
  await inOrganizationWrite(runtime, principal, (tx) =>
    createSecret(tx, { orgId: orgA, input, cipher }),
  );
  await service.start(write, await row());
  const session = async () => readCredentialsPayload(cipher, await row()).oauth?.session;
  /** Polls as soon as the provider allows it. */
  const poll = async () => {
    const payload = readCredentialsPayload(cipher, await row());
    expect.assert(payload.oauth?.session);
    payload.oauth.session.next_poll_at = 0;
    await inOrganizationWrite(runtime, principal, (tx) =>
      tx
        .update(secrets)
        .set(cipher.encrypt(JSON.stringify(payload), { org_id: orgA, id, revision: 1 }))
        .where(eq(secrets.id, id)),
    );
    return service.complete(write, await row());
  };
  return { poll, session };
};

test.skipIf(!dbUrl)(
  'a provider that gives no verdict keeps the device sign-in pending',
  async () => {
    const device = await startedDevice([
      () => Response.json({ error: 'server_error' }, { status: 503 }),
      () => new Response('Too many requests', { status: 429, headers: { 'retry-after': '60' } }),
      () => {
        throw new OAuthTransportError(new Error('timeout'));
      },
      () =>
        Response.json({ access_token: 'synthetic-access', token_type: 'Bearer', expires_in: 3600 }),
    ]);
    expect(await device.poll()).toStrictEqual({ status: 'pending', interval_seconds: 6 });
    const asked = Date.now();
    expect(await device.poll()).toStrictEqual({ status: 'pending', interval_seconds: 60 });
    expect((await device.session())?.next_poll_at).toBeGreaterThanOrEqual(asked + 60_000);
    expect(await device.poll()).toStrictEqual({ status: 'pending', interval_seconds: 16 });
    expect(await device.poll()).toStrictEqual({ status: 'authorized' });
  },
);

test.skipIf(!dbUrl)('a refusal still ends the poll at once', async () => {
  const refused = [
    () => Response.json({ error: 'access_denied' }, { status: 400 }),
    () => Response.json({ error: 'expired_token' }, { status: 400 }),
    () => Response.json({ error: 'invalid_client' }, { status: 401 }),
    // Malm's own rule against private addresses, not an outage.
    () => {
      throw new OAuthTransportError(
        new ApiError({ status: 400, code: 'OUTBOUND_DESTINATION_NOT_PERMITTED', message: 'No.' }),
      );
    },
  ];
  const device = await startedDevice([...refused]);
  for (let polls = 0; polls < refused.length; polls += 1) {
    await expect(device.poll()).rejects.toMatchObject({ code: 'SECRET_AUTHORIZATION_FAILED' });
  }
});
