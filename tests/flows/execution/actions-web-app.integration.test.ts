import { describe, expect, test, vi } from 'vitest';
import { executionSchema } from '@malm/eval-contracts';
import type * as Admission from '../../../apps/api/src/evals/executions/admission.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import {
  evaluation,
  id,
  manifest,
  org,
  sessionCookie,
  useActionsSuite,
  webAppOrigin,
} from './actions.fixture.ts';

// Model and sandbox secrets are not the subject: the session, Origin check and routes are real.
vi.mock('../../../apps/api/src/evals/executions/admission.ts', async (original) => ({
  ...(await original<typeof Admission>()),
  executionCredentialReadiness: () => Promise.resolve({ credentials: [], blockers: [] }),
}));

describe.skipIf(!dbUrl)(
  'a web app session lists, creates and cancels executions through /v1',
  () => {
    const suite = useActionsSuite({ webApp: true });
    const asWebApp = (
      method: 'GET' | 'POST',
      path: string,
      options: { payload?: object; origin?: string } = {},
    ) =>
      suite.inject({
        method,
        url: `/v1/orgs/${org}${path}`,
        headers: { cookie: sessionCookie, origin: options.origin ?? webAppOrigin },
        ...(options.payload ? { payload: options.payload } : {}),
      });

    test('the same session lists, creates, lists again and cancels', async () => {
      vi.spyOn(suite.store, 'verify').mockResolvedValue({
        bucket: 'fixture',
        key: manifest.key,
        bytes: manifest.bytes,
        sha256: manifest.sha256,
      });
      vi.spyOn(suite.store, 'readJson').mockResolvedValue({
        schema_version: 1,
        org_id: org,
        evaluation_id: evaluation,
        revision: manifest.revision,
        upload_id: id(900),
        files: [],
      });
      const before = await asWebApp('GET', '/executions');
      expect(before.statusCode).toBe(200);

      const created = await asWebApp('POST', '/executions', {
        payload: {
          evaluation_id: evaluation,
          request_id: id(501),
          expected_revision: manifest.revision,
          input_sha256: manifest.sha256,
        },
      });
      expect(created.statusCode, created.body).toBe(202);
      const execution = executionSchema.parse(created.json());
      expect(execution.status).toBe('queued');

      const listed = await asWebApp('GET', '/executions');
      expect(listed.body).toContain(execution.id);

      const cancelled = await asWebApp('POST', `/executions/${execution.id}/cancel`, {
        payload: {},
      });
      expect(cancelled.statusCode, cancelled.body).toBe(200);
      expect(executionSchema.parse(cancelled.json()).status).toBe('cancelled');
    });

    test('a change from another origin is refused and nothing changes', async () => {
      const refused = await asWebApp('POST', `/executions/${id(502)}/cancel`, {
        payload: {},
        origin: 'https://evil.example',
      });
      expect({
        status: refused.statusCode,
        code: refused.json<{ error: { code: string } }>().error.code,
      }).toStrictEqual({ status: 403, code: 'ORIGIN_NOT_ALLOWED' });
    });
  },
);
