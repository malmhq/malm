import { afterAll, describe, expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { apiErrorResponseSchema, jsonObjectSchema, parseJson } from '@malm/contracts';
import { executionPreviewSchema } from '@malm/eval-contracts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { apiKey, evaluation, org, reference, useSubmissionServer } from './submission.fixture.ts';

/** The selected sandbox is read and checked before a run, at preview and at submission. */
describe.skipIf(!dbUrl)('sandbox capabilities before a run', () => {
  const server = useSubmissionServer();

  const selectSandbox = async (provider: string) => {
    await server.admin.execute(
      sql`INSERT INTO malm.sandbox_selections(org_id,provider) VALUES (${org}::uuid,${provider})
        ON CONFLICT (org_id) DO UPDATE SET provider=EXCLUDED.provider`,
    );
  };

  const setNetwork = async (network: 'public' | 'sealed') => {
    // The eval config never bumps its own revision; the harness updates it in place.
    await server.admin.execute(
      sql`UPDATE malm.evaluations
        SET config=jsonb_set(config,'{settings,network}',${JSON.stringify(network)}::jsonb)
        WHERE org_id=${org}::uuid AND id=${evaluation}::uuid`,
    );
  };

  const preview = async () => {
    const response = await fetch(
      `${server.origin}/v1/orgs/${org}/evaluations/${evaluation}/executions/preview`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      },
    );
    expect(response.status).toBe(200);
    return executionPreviewSchema.parse(await response.json());
  };

  afterAll(async () => {
    await server.admin.execute(sql`DELETE FROM malm.sandbox_selections`);
  });

  test('an unverified provider warns about what it cannot back and refuses a sealed eval', async () => {
    await selectSandbox('modal');
    await setNetwork('sealed');
    const result = await preview();
    expect(result.blockers.map((blocker) => blocker.code)).toContain(
      'SANDBOX_NETWORK_POLICY_UNSUPPORTED',
    );
    expect(result.warnings[0]).toMatchObject({
      code: 'SANDBOX_CAPABILITY_UNVERIFIED',
      message:
        'Malm has not verified that the modal sandbox can keep the model key out of the sandbox, build the prepared image, bound a sandbox’s lifetime.',
    });
  });

  test('an unverified provider with an open network warns but does not refuse', async () => {
    await selectSandbox('modal');
    await setNetwork('public');
    const result = await preview();
    expect(result.blockers.map((blocker) => blocker.code)).not.toContain(
      'SANDBOX_NETWORK_POLICY_UNSUPPORTED',
    );
    expect(result.warnings.map((warning) => warning.code)).toStrictEqual([
      'SANDBOX_CAPABILITY_UNVERIFIED',
    ]);
  });

  test('a sealed eval is refused at submission before any execution is created', async () => {
    await selectSandbox('modal');
    await setNetwork('sealed');
    const before = (await server.admin.execute(sql`SELECT id FROM malm.executions`)).rows;
    const response = await fetch(`${server.origin}/v1/orgs/${org}/executions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        evaluation_id: evaluation,
        request_id: '70000000-0000-4000-8000-000000000090',
        expected_revision: 1,
        input_sha256: reference.sha256,
      }),
    });
    expect(response.status).toBe(409);
    const body = apiErrorResponseSchema.parse(
      jsonObjectSchema.parse(parseJson(await response.text())),
    );
    expect(body.error).toMatchObject({
      code: 'SANDBOX_NETWORK_POLICY_UNSUPPORTED',
      message:
        'The modal sandbox cannot keep the trial network closed (settings.network "sealed").',
      hint: 'Set settings.network to "public" and run malm eval setup again, or run this evaluation on a sandbox that can seal the network.',
    });
    expect((await server.admin.execute(sql`SELECT id FROM malm.executions`)).rows).toStrictEqual(
      before,
    );
  });
});
