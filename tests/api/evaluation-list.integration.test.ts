import { afterAll, expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { toJsonValue } from '@malm/contracts';
import {
  evaluationListSchema,
  hostedEvalConfigSchema,
  sealTrialSelection,
  trialSelectionBatch,
  trialSelectionSchema,
} from '@malm/eval-contracts';
import { config as fixtureConfig } from '../../apps/evals/src/execution/rerun.fixture.ts';
import type { Database } from '../../apps/api/src/database/connection.ts';
import { buildServers } from '../../apps/api/src/server.ts';
import { unusedBuiltIn } from '../../apps/api/src/auth/built-in/unused.fixture.ts';
import { dbUrl, openDisposablePostgres } from '../support/disposable-postgres.fixture.ts';
import { enrollOrganization } from '../support/organizations.fixture.ts';

const id = (n: number) => `62000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const org = id(1);
const other = id(2);
const at = (day: number) => `2026-01-${String(day).padStart(2, '0')}T00:00:00.000Z`;

// Seeded runs have no trial results, so a settled one reads as incomplete.
// Executed: E (day 13), A (12, its older run on day 10 is not the last), B (11). Never executed: D, then C.
const evaluations = [
  {
    n: 10,
    name: 'Billing MCP',
    created: 1,
    scenarios: 2,
    runs: [
      [10, 'completed'],
      [12, 'running'],
    ],
  },
  { n: 11, name: 'billing cli', created: 2, scenarios: 1, runs: [[11, 'failed']] },
  { n: 12, name: 'Search', created: 3, scenarios: 3, runs: [] },
  { n: 13, name: 'Orders', created: 4, scenarios: 1, runs: [] },
  { n: 14, name: 'Inventory billing', created: 5, scenarios: 1, runs: [[13, 'completed']] },
] as const;
const configFor = (name: string, evaluation: string, scenarios: number) =>
  JSON.stringify(
    hostedEvalConfigSchema.parse({
      ...fixtureConfig,
      name,
      evaluation_id: evaluation,
      scenarios: fixtureConfig.scenarios.slice(0, scenarios),
    }),
  );

const agents = [
  { harness: 'codex', model: 'openai/model-a', host: 'openai' },
  { harness: 'claude', model: 'anthropic/model-b', host: 'anthropic' },
];
const inputs = JSON.stringify({
  key: 'inputs/manifest',
  sha256: 'a'.repeat(64),
  bytes: 100,
  revision: 1,
});
const selection = (n: number, index: number, body: string) => {
  const config = hostedEvalConfigSchema.parse(JSON.parse(body));
  const manifest = sealTrialSelection(config);
  const trials = trialSelectionBatch(id(n * 10 + index), config, {
    manifest,
    offset: 0,
    limit: 64,
  });
  return JSON.stringify({
    manifest: toJsonValue(manifest),
    trials: trials.map((trial) => trialSelectionSchema.strip().parse(trial)),
  });
};
const work = (request: string) => ({
  action: 'execute',
  action_revision: 1,
  request_id: request,
  request_hash: 'a'.repeat(64),
  state: 'queued',
  requested_by: { kind: 'api-key', id: 'test' },
  requested_at: at(1),
});
const seed = async (admin: Database) => {
  for (const { n, name, created, scenarios, runs } of evaluations) {
    const body = configFor(name, id(n), scenarios);
    await admin.execute(sql`INSERT INTO malm.evaluations(id,org_id,config,created_at,created_by_kind,created_by_id)
      VALUES (${id(n)},${org},${body}::jsonb,${at(created)},'api-key','test')`);
    for (const [index, [day, status]] of runs.entries()) {
      const request = id(n * 10 + index + 500);
      await admin.execute(sql`INSERT INTO malm.executions(id,org_id,evaluation_id,config,inputs,selection,status,current_request_id,created_at,created_by_kind,created_by_id)
        VALUES (${id(n * 10 + index)},${org},${id(n)},${body}::jsonb,${inputs}::jsonb,${selection(n, index, body)}::jsonb,${status},${request},${at(day)},'api-key','test')`);
      await admin.execute(sql`INSERT INTO malm.execution_requests(id,execution_id,org_id,kind,request,resources,request_sha256)
        VALUES (${request},${id(n * 10 + index)},${org},'submit',${JSON.stringify(work(request))}::jsonb,
          ${'{"concurrency":1,"cpu_millis":1000,"memory_mib":512,"disk_mib":1024,"pids":64,"timeout_seconds":60}'}::jsonb,${'a'.repeat(64)})`);
      await admin.execute(
        sql`INSERT INTO malm.execution_states(execution_id,org_id) VALUES (${id(n * 10 + index)},${org})`,
      );
    }
  }
  await admin.execute(sql`INSERT INTO malm.evaluations(id,org_id,config,created_by_kind,created_by_id)
    VALUES (${id(99)},${other},${configFor('Billing elsewhere', id(99), 1)}::jsonb,'api-key','test')`);
};

let closeDatabase: (() => Promise<void>) | undefined;
let publicApi: Awaited<ReturnType<typeof buildServers>>['publicApi'] | undefined;
afterAll(async () => {
  await publicApi?.close();
  await closeDatabase?.();
});

const list = async (query: string) => {
  const response = await publicApi?.inject({
    url: `/v1/orgs/${org}/evaluations?${query}`,
    headers: { authorization: 'Bearer malm_fixture' },
  });
  expect(response?.statusCode, response?.body).toBe(200);
  return evaluationListSchema.parse(response?.json());
};
const names = (page: { items: { name: string }[] }) => page.items.map((item) => item.name);

test.skipIf(!dbUrl)(
  'the evaluation list searches, summarises and pages by last execution',
  async () => {
    const database = await openDisposablePostgres('evaluation-list');
    closeDatabase = database.close;
    const api = await database.connect('malm_api');
    await enrollOrganization(database.admin, org, 'Listing');
    await enrollOrganization(database.admin, other, 'Other');
    await seed(database.admin);
    ({ publicApi } = await buildServers({
      ...unusedBuiltIn,
      pool: api,
      verifyBuiltInApiKey: () =>
        Promise.resolve({
          actor: { kind: 'api-key', id: 'fixture-key' },
          org_id: org,
          organization_name: 'Listing',
        }),
    }));

    const all = await list('limit=100');
    expect(
      all.items.map((item) => [
        item.name,
        item.scenario_count,
        item.agents,
        item.last_execution_status,
        item.last_execution_verdict,
        item.last_execution_mark,
        item.last_executed_at,
      ]),
    ).toStrictEqual([
      ['Inventory billing', 1, agents, 'completed', 'incomplete', 'failed', at(13)],
      ['Billing MCP', 2, agents, 'running', null, 'running', at(12)],
      ['billing cli', 1, agents, 'failed', 'incomplete', 'failed', at(11)],
      ['Orders', 1, agents, null, null, null, null],
      ['Search', 3, agents, null, null, null, null],
    ]);
    expect(all.next_cursor).toBeNull();

    const paged: string[][] = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<typeof list>> = await list(
        `limit=2${cursor ? `&cursor=${cursor}` : ''}`,
      );
      paged.push(names(page));
      cursor = page.next_cursor;
    } while (cursor);
    expect(paged).toStrictEqual([
      ['Inventory billing', 'Billing MCP'],
      ['billing cli', 'Orders'],
      ['Search'],
    ]);
  },
);

test.skipIf(!dbUrl)(
  'q matches names case-insensitively, keeps paging and treats wildcards as text',
  async () => {
    const first = await list('q=billing&limit=2');
    expect(names(first)).toStrictEqual(['Inventory billing', 'Billing MCP']);
    expect(names(await list(`q=BILLING&limit=2&cursor=${first.next_cursor ?? ''}`))).toStrictEqual([
      'billing cli',
    ]);
    expect(names(await list('q=%25&limit=100'))).toStrictEqual([]);
    expect(names(await list('q=&limit=100'))).toHaveLength(5);
  },
);
