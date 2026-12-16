import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { ApiError } from '@malm/contracts';
import { publicPublicationSchema } from '@malm/eval-contracts';
import { publicationSecretResolver } from '../../../apps/api/src/evals/publication/runtime/secrets.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import {
  parseBody,
  privateBucket,
  promotionResponseSchema,
  usePublicationFlow,
} from './flow.fixture.ts';

describe.skipIf(!dbUrl)('publication secret redaction over real PostgreSQL', () => {
  const flow = usePublicationFlow();
  const { s3, seedEvaluation, expectedPublic, seedReportExecution, reportUrl } = flow;

  test('publishes an execution whose frozen secret supplies the redaction value', async () => {
    const { evaluationId, evaluationConfig } = await seedEvaluation();
    const secretId = randomUUID();
    const secretName = `frozen-${secretId.slice(0, 8)}`;
    const value = `secret-value-${randomUUID()}`;
    const sealed = flow.cipher.encrypt(JSON.stringify({ value: value, history: [] }), {
      org_id: flow.orgA,
      id: secretId,
      revision: 1,
    });
    // The publisher's operator role cannot read secret rows; the resolver
    // reads this one through the organization's API role.
    await flow.admin.execute(sql`INSERT INTO malm.secrets
      (id, org_id, name, use, kind, auth, destinations, encrypted_token, key_id)
      VALUES (${secretId}, ${flow.orgA}::uuid, ${secretName}, 'trial', 'static',
        '{"type":"static"}'::jsonb, '["https://example.invalid"]'::jsonb,
        ${sealed.encrypted_token}, ${sealed.key_id})`);
    const report = await seedReportExecution(evaluationId, evaluationConfig, {
      secret: { id: secretId, name: secretName, revision: 1, value },
    });

    const published = await flow.connected.publicApi.inject({
      method: 'POST',
      url: reportUrl(flow.orgA, 'publish'),
      headers: { authorization: 'Bearer malm_test-a' },
      payload: { subject_kind: 'execution', subject_id: report.executionId, ...report.approval },
    });
    expect(published.statusCode).toBe(200);
    expect(parseBody(promotionResponseSchema, published)).toStrictEqual({
      request_id: report.approval.request_id,
      phase: 'published',
    });

    const publicReport = await flow.connected.publicApi.inject({
      method: 'GET',
      url: `/v1/public/publications/${report.slug}`,
    });
    expect(publicReport.statusCode).toBe(200);
    expect(parseBody(publicPublicationSchema, publicReport)).toStrictEqual(expectedPublic(report));
  });

  test('publishes an older execution after its secret is replaced', async () => {
    const { evaluationId, evaluationConfig } = await seedEvaluation();
    const secretId = randomUUID();
    const secretName = `replaced-${secretId.slice(0, 8)}`;
    const value = `secret-value-${randomUUID()}`;
    const created = await flow.connected.publicApi.inject({
      method: 'POST',
      url: `/v1/orgs/${flow.orgA}/secrets`,
      headers: { authorization: 'Bearer malm_test-a' },
      payload: {
        id: secretId,
        name: secretName,
        use: 'trial',
        auth: { type: 'static' },
        destinations: ['https://example.invalid'],
        value,
      },
    });
    expect(created.statusCode).toBe(201);
    const replaced = await flow.connected.publicApi.inject({
      method: 'PUT',
      url: `/v1/orgs/${flow.orgA}/secrets/${secretId}`,
      headers: { authorization: 'Bearer malm_test-a' },
      payload: { expected_revision: 1, value: `secret-value-${randomUUID()}` },
    });
    expect(replaced.statusCode).toBe(200);

    // The report was produced with revision 1; the replaced row must still
    // supply the value that run sent to its target.
    const report = await seedReportExecution(evaluationId, evaluationConfig, {
      secret: { id: secretId, name: secretName, revision: 1, value },
    });
    const published = await flow.connected.publicApi.inject({
      method: 'POST',
      url: reportUrl(flow.orgA, 'publish'),
      headers: { authorization: 'Bearer malm_test-a' },
      payload: { subject_kind: 'execution', subject_id: report.executionId, ...report.approval },
    });
    expect(published.statusCode).toBe(200);
    expect(parseBody(promotionResponseSchema, published)).toStrictEqual({
      request_id: report.approval.request_id,
      phase: 'published',
    });
  });

  test('refuses frozen secret values the publisher cannot read', async () => {
    const { evaluationId, evaluationConfig } = await seedEvaluation();
    const secretId = randomUUID();
    const secretName = `unreadable-${secretId.slice(0, 8)}`;
    // The stored payload lacks the field the frozen reference names. Its history
    // still holds the fingerprinted value, so only the missing field refuses it.
    const sealed = flow.cipher.encrypt(JSON.stringify({ history: ['unused-frozen-value'] }), {
      org_id: flow.orgA,
      id: secretId,
      revision: 1,
    });
    await flow.admin.execute(sql`INSERT INTO malm.secrets
      (id, org_id, name, use, kind, auth, destinations, encrypted_token, key_id)
      VALUES (${secretId}, ${flow.orgA}::uuid, ${secretName}, 'trial', 'static',
        '{"type":"static"}'::jsonb, '["https://example.invalid"]'::jsonb,
        ${sealed.encrypted_token}, ${sealed.key_id})`);
    const report = await seedReportExecution(evaluationId, evaluationConfig, {
      secret: {
        id: secretId,
        name: secretName,
        revision: 1,
        value: 'unused-frozen-value',
      },
    });
    const sources = { tenant: flow.api, store: s3().store, bucket: privateBucket };
    for (const resolve of [
      publicationSecretResolver(sources),
      publicationSecretResolver({ ...sources, secrets: flow.cipher }),
    ]) {
      await expect(
        resolve({
          orgId: flow.orgA,
          evaluationId,
          executionId: report.executionId,
          source: report.manifestRef,
        }),
      ).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof ApiError && error.code === 'PUBLICATION_SECRETS_UNAVAILABLE',
      );
    }
  });
});
