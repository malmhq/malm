import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { z } from 'zod';
import type { policyExpressionsSchema } from './policies.schema.ts';
import { snapshotPoliciesSchema } from './policies.schema.ts';

const migrations = new URL('../../migrations-next/', import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, migrations), 'utf8');

/** Drops schema/table qualifiers and spacing so snapshot and SQL text compare. */
const normalize = (expression: string): string =>
  expression
    .replaceAll(/"malm"\."[a-z_]+"\./g, '')
    .replaceAll('"', '')
    .replaceAll(/\s+/g, ' ')
    .trim();

const policyPattern =
  /(CREATE|ALTER) POLICY "(\w+)" ON "?malm"?\."?(\w+)"?(?: AS \w+)?(?: FOR \w+)?(?: TO "?\w+"?)? (?:USING \((.*?)\))?(?: ?WITH CHECK \((.*)\))?\s*$/s;

type Expressions = z.infer<typeof policyExpressionsSchema>;

const expressionsOf = (using: string | undefined, withCheck: string | undefined): Expressions => ({
  ...(using === undefined ? {} : { using: normalize(using) }),
  ...(withCheck === undefined ? {} : { withCheck: normalize(withCheck) }),
});

const dropPolicy = (policies: Map<string, Expressions>, statement: string) => {
  const dropped = /^DROP POLICY "(\w+)" ON "malm"\."(\w+)"/u.exec(statement.trim());
  if (dropped) {
    policies.delete(`${dropped[2] ?? ''}.${dropped[1] ?? ''}`);
  }
  return Boolean(dropped);
};

const applyStatement = (policies: Map<string, Expressions>, statement: string) => {
  if (dropPolicy(policies, statement)) {
    return;
  }
  const [, verb, name, table, using, withCheck] = policyPattern.exec(statement.trim()) ?? [];
  if (verb === undefined) {
    return;
  }
  const key = `${table ?? ''}.${name ?? ''}`;
  const next = verb === 'CREATE' ? {} : { ...policies.get(key) };
  policies.set(key, { ...next, ...expressionsOf(using, withCheck) });
};

/** The final USING / WITH CHECK per policy: 0000 creates it, 0002 alters it, 0003 drops some. */
const sqlPolicies = (): Map<string, Expressions> => {
  const policies = new Map<string, Expressions>();
  const sql = [
    '0000_baseline.sql',
    '0002_controller_discovery.sql',
    '0003_drop_controller_fleets.sql',
  ]
    .map(read)
    .join('\n');
  for (const statement of sql.split(/;(?:--> statement-breakpoint)?\n|;--> statement-breakpoint/)) {
    applyStatement(policies, statement);
  }
  return policies;
};

const snapshotPolicies = (): Map<string, Expressions> => {
  const snapshot = snapshotPoliciesSchema.parse(JSON.parse(read('meta/0003_snapshot.json')));
  const policies = new Map<string, Expressions>();
  for (const table of Object.values(snapshot.tables)) {
    for (const policy of Object.values(table.policies ?? {})) {
      policies.set(`${table.name}.${policy.name}`, expressionsOf(policy.using, policy.withCheck));
    }
  }
  return policies;
};

test('every policy in the latest snapshot equals its final SQL expressions', () => {
  const sql = sqlPolicies();
  expect(sql.size).toBeGreaterThan(40);
  expect(Object.fromEntries(snapshotPolicies())).toStrictEqual(Object.fromEntries(sql));
});
