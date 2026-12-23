import type { Page } from 'playwright';
import { expect } from 'vitest';
import { secretCipher } from '../../apps/api/src/secrets/encryption.ts';
import { apiOrigin } from './web-app-stack.fixture.ts';
import {
  rowSchema,
  secretRowsSchema,
  startedSchema,
  storedSecretSchema,
} from './plan-sign-in.schema.ts';

export const seen: string[] = [];
export const api = async (
  page: Page,
  path: string,
  { body, method = 'POST' }: { body?: unknown; method?: string } = {},
): Promise<{ status: number; body: unknown }> => {
  const result = await page.evaluate(
    async (request) => {
      const response = await fetch(request.url, {
        method: request.method,
        credentials: 'include',
        ...(request.body === undefined
          ? {}
          : { headers: { 'content-type': 'application/json' }, body: request.body }),
      });
      return { status: response.status, text: await response.text() };
    },
    {
      url: `${apiOrigin}${path}`,
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    },
  );
  seen.push(result.text);
  const parsed: unknown = JSON.parse(result.text);
  return { status: result.status, body: parsed };
};

export const signInsPath = (organizationId: string) => `/v1/orgs/${organizationId}/plan-sign-ins`;

export const start = async (page: Page, organizationId: string, plan = 'opencode-go-plan') => {
  const started = await api(page, signInsPath(organizationId), { body: { plan } });
  expect(started.status).toBe(201);
  const { id } = startedSchema.parse(started.body);
  return { id, check: `${signInsPath(organizationId)}/${id}/check`, body: started.body };
};

/** Past the fake's one-second polling interval. */
export const nextPoll = () => new Promise((done) => setTimeout(done, 1100));

export const plans = async (page: Page, organizationId: string, name = 'opencode-go-plan') => {
  const list = await api(page, `/v1/orgs/${organizationId}/secrets`, { method: 'GET' });
  return secretRowsSchema
    .parse(list.body)
    .items.filter((item) => item['name'] === name && item['status'] === 'active');
};

/** The value the controller would stage, read back from the encrypted row. */
export const storedValue = (rows: string[], name = 'opencode-go-plan') => {
  const row = rows
    .map((text) => rowSchema.parse(JSON.parse(text)))
    .find((value) => value['name'] === name && value['status'] === 'active');
  expect.assert(row);
  const stored = storedSecretSchema.parse(row);
  const cipher = secretCipher({ active: 'test', keys: { test: 'ab'.repeat(32) } });
  return cipher.decrypt(stored);
};
