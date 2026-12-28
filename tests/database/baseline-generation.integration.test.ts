import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, test } from 'vitest';
import { baselinePath, withoutDroppedTables } from './baseline.fixture.ts';

const run = promisify(execFile);
const apiRoot = fileURLToPath(new URL('../../apps/api/', import.meta.url));
const schemaEntry = fileURLToPath(
  new URL('../../apps/api/src/evals/database/tables/index.ts', import.meta.url),
);
const drizzleKit = fileURLToPath(
  new URL('../../apps/api/node_modules/.bin/drizzle-kit', import.meta.url),
);
const beginMarker = '-- BEGIN GENERATED (drizzle-kit 0000_baseline)\n';
const endMarker = '\n\n-- END GENERATED';

const generatedSection = (sqlText: string) => {
  const start = sqlText.indexOf(beginMarker);
  const end = sqlText.indexOf(endMarker);
  if (start < 0 || end < 0) {
    throw new Error('The baseline lost its generated-section markers.');
  }
  return sqlText.slice(start + beginMarker.length, end).trimEnd();
};

/**
 * Migration 0014 adds the table, its row-level security, two foreign keys and two
 * policies after the baseline. Count the statements so an unexpected one fails.
 */
const withoutSandboxSelections = (sqlText: string) => {
  const statements = sqlText.split('--> statement-breakpoint\n');
  const kept = statements.filter((statement) => !/"malm"\."sandbox_selections"/u.test(statement));
  if (statements.length - kept.length !== 6) {
    throw new Error('The sandbox_selections back-transform matched an unexpected statement count.');
  }
  return kept.join('--> statement-breakpoint\n');
};

/**
 * Migration 0025 rebuilds the publications table for per-run visibility. Its columns, keys and
 * policies differ from the baseline's, so both sides drop the table; `drizzle-kit check` and the
 * 0025 snapshot cover its current shape.
 */
const withoutPublications = (sqlText: string) =>
  sqlText
    .split('--> statement-breakpoint\n')
    .filter((statement) => !/"malm"\."publications"/u.test(statement))
    .join('--> statement-breakpoint\n');

/** Migration 0030 adds the pending sign-in table, its row-level security, a foreign key and a policy. */
const withoutSignIns = (sqlText: string) => {
  const statements = sqlText.split('--> statement-breakpoint\n');
  const kept = statements.filter((statement) => !/"malm"\."plan_sign_ins"/u.test(statement));
  if (statements.length - kept.length !== 4) {
    throw new Error('The plan_sign_ins back-transform matched an unexpected statement count.');
  }
  return kept.join('--> statement-breakpoint\n');
};

describe('the baseline is generated from the next/ schemas', () => {
  test('drizzle-kit check accepts the committed migrations', async () => {
    const { stdout, stderr } = await run(
      drizzleKit,
      ['check', '--config', 'drizzle.next.config.ts'],
      { cwd: apiRoot },
    );
    expect(`${stdout}${stderr}`).not.toMatch(/error|drift/iu);
  });

  test('regenerating the schema reproduces the committed SQL', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'malm-baseline-'));
    try {
      // A plain object default export keeps the temp config independent of the
      // repository's module resolution.
      const config = {
        dialect: 'postgresql',
        schema: [schemaEntry],
        out: join(directory, 'migrations'),
        schemaFilter: ['malm', 'auth', 'public'],
      };
      await writeFile(
        join(directory, 'drizzle.config.ts'),
        `export default ${JSON.stringify(config)};\n`,
      );
      await run(
        drizzleKit,
        ['generate', '--config', join(directory, 'drizzle.config.ts'), '--name', 'baseline'],
        { cwd: directory },
      );
      const regenerated = withoutPublications(
        await readFile(join(directory, 'migrations/0000_baseline.sql'), 'utf8'),
      );
      const committed = await readFile(baselinePath, 'utf8');
      // Migration 0002 alters the controller policies to the missing-ok form of
      // the setting; apps/api policies.test.ts proves the snapshot matches it.
      // Migration 0005 adds execution_states.capacity_wait after the baseline; migration 0006
      // adds analyses.reviewer_agent. Migration 0007 lets the
      // controller read OAuth credentials and store a refreshed token. Migration 0010 adds
      // connections.use. Migration 0011 renames the connections table, constraints and policies
      // to secrets. Migration 0013 renames attempts.pod_identity to sandbox. Migration 0014 adds
      // sandbox_selections and connections.(org_id,id) as the unique key its foreign key needs.
      // Migration 0015 lets a disabled secret keep its name, so only active rows are unique;
      // migration 0016 drops the model gateway's tables and policies. Migration 0017 drops
      // attempts.lease_expires_at and analyses.lease_expires_at and keeps a requeued attempt's epoch.
      // Migration 0023 adds organization.created_by_user_id and the unique account provider index. Migration 0027 makes auth.verification.id text. Migration 0028 adds organization.domain. Migration 0018 drops the reviewer columns the prepared_image column and the recovery_required analysis status.
      const baselineForm = withoutSandboxSelections(
        withoutSignIns(regenerated)
          // Migration 0030 adds secrets.expires_at and secrets.plan_type.
          .replace('\t"plan_type" text,\n', '')
          .replace(
            /(\t"checked_at" timestamp \(3\) with time zone,\n)\t"expires_at" timestamp \(3\) with time zone,\n/u,
            '$1',
          )
          .replaceAll(/"secrets(_[a-z_]+)?"/gu, '"connections$1"')
          .replace('\t"domain" text,\n', '')
          // Migration 0035 adds user.domain_choice_pending.
          .replace('\t"domain_choice_pending" boolean DEFAULT false NOT NULL,\n', '')
          // Migration 0032 adds organization.domain_join.
          .replace('\t"domain_join" boolean DEFAULT true NOT NULL,\n', '')
          .replace('\t"created_by_user_id" uuid,\n', '')
          .replace(
            'CREATE TABLE "auth"."verification" (\n\t"id" text PRIMARY KEY NOT NULL,',
            'CREATE TABLE "auth"."verification" (\n\t"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,',
          )
          .replace(
            '\tCONSTRAINT "organization_slug_unique" UNIQUE("slug"),\n\tCONSTRAINT "organization_domain_unique" UNIQUE("domain"),\n\tCONSTRAINT "organization_created_by_user_id_unique" UNIQUE("created_by_user_id")\n',
            '\tCONSTRAINT "organization_slug_unique" UNIQUE("slug")\n',
          )
          .replace(
            /ALTER TABLE "auth"\."organization" ADD CONSTRAINT "organization_created_by_user_id_user_id_fk"[^\n]*\n/u,
            '',
          )
          .replace(/CREATE UNIQUE INDEX "account_provider_account_unique"[^\n]*\n/u, '')
          .replace("AND kind IN ('static', 'oauth2') AND status", "AND kind = 'static' AND status")
          .replace(/CREATE POLICY "connections_controller_refresh" [^\n]*\n/u, '')
          .replaceAll("current_setting('malm.org_id', true)", "current_setting('malm.org_id')")
          .replace('\t"capacity_wait" jsonb,\n', '')
          // Migration 0031 adds attempts.facts.
          .replace('\t"facts" jsonb,\n', '')
          // Migration 0032 adds executions.git.
          .replace('\t"git" jsonb,\n', '')
          // Migration 0033 adds executions.sealed_config_sha256.
          .replace('\t"sealed_config_sha256" text,\n', '')
          // Migration 0034 adds secrets.sign_in_required_at.
          .replace('\t"sign_in_required_at" timestamp (3) with time zone,\n', '')
          .replace('\t"reviewer_agent" jsonb NOT NULL,\n', '')
          .replace('\t"use" text NOT NULL,\n', '')
          .replace(
            `\tCONSTRAINT "connections_use_check" CHECK ("use" IN ('trial', 'model', 'sandbox', 'plan')),\n`,
            '',
          )
          .replace('\t"sandbox" jsonb,\n', '\t"pod_identity" jsonb,\n')
          .replace(
            '\t"released_at" timestamp (3) with time zone,\n\t"finished_at" timestamp (3) with time zone,\n\t"cancel_requested_at"',
            '\t"released_at" timestamp (3) with time zone,\n\t"lease_expires_at" timestamp (3) with time zone,\n\t"finished_at" timestamp (3) with time zone,\n\t"cancel_requested_at"',
          )
          .replace(
            '\t"controller_id" uuid,\n\t"launch_intent" jsonb,\n',
            '\t"controller_id" uuid,\n\t"controller_epoch" integer DEFAULT 0 NOT NULL,\n\t"lease_expires_at" timestamp (3) with time zone,\n\t"launch_intent" jsonb,\n',
          )
          .replace(
            `\tCONSTRAINT "attempts_sha256_check" CHECK ("malm"."attempts"."request_sha256" ~ '^[a-f0-9]{64}$')\n`,
            () =>
              `\tCONSTRAINT "attempts_sha256_check" CHECK ("malm"."attempts"."request_sha256" ~ '^[a-f0-9]{64}$'),\n\tCONSTRAINT "attempts_controller_epoch_check" CHECK ("malm"."attempts"."controller_epoch" >= 0),\n\tCONSTRAINT "attempts_controller_owner_check" CHECK (("malm"."attempts"."controller_id" IS NULL AND "malm"."attempts"."controller_epoch" = 0 AND "malm"."attempts"."lease_expires_at" IS NULL) OR ("malm"."attempts"."controller_id" IS NOT NULL AND "malm"."attempts"."controller_epoch" > 0 AND "malm"."attempts"."lease_expires_at" IS NOT NULL))\n`,
          )
          .replace(
            'CREATE INDEX "attempts_reconciliation" ON "malm"."attempts" USING btree ("controller_id","execution_id","trial_id","attempt");--> statement-breakpoint\n',
            'CREATE INDEX "attempts_reconciliation" ON "malm"."attempts" USING btree ("controller_id","execution_id","trial_id","attempt");--> statement-breakpoint\nCREATE INDEX "attempts_lease" ON "malm"."attempts" USING btree ("lease_expires_at");--> statement-breakpoint\n',
          )
          .replace(
            `\tCONSTRAINT "connections_org_id_id_key" UNIQUE("org_id","id"),\n`,
            `\tCONSTRAINT "connections_org_id_name_key" UNIQUE("org_id","name"),\n`,
          )
          .replace(/CREATE UNIQUE INDEX "connections_org_id_name_active_key" [^\n]*\n/u, '')
          .replace('\t"plan" text,\n', '')
          .replace(
            '\t"preparation" jsonb,\n',
            '\t"preparation" jsonb,\n\t"prepared_image" jsonb,\n',
          )
          .replace('\t"outcome" jsonb,\n', '\t"outcome" jsonb,\n\t"reviewer" jsonb,\n')
          .replace(
            '\t"source" jsonb NOT NULL,\n\t"reviewer_index"',
            '\t"source" jsonb NOT NULL,\n\t"reviewer" jsonb,\n\t"reviewer_index"',
          )
          .replace(
            '\'cancelled\')),\n\tCONSTRAINT "analyses_reviewer_index_check"',
            "'cancelled', 'recovery_required')),\n\tCONSTRAINT \"analyses_reviewer_index_check\"",
          )
          .replace(
            '\t"selection" jsonb NOT NULL,\n\t"status" text NOT NULL,\n',
            '\t"selection" jsonb NOT NULL,\n\t"status" text NOT NULL,\n\t"uses_plan_auth" boolean DEFAULT false NOT NULL,\n',
          )
          .replace(
            `,\n\tCONSTRAINT "executions_plan_check" CHECK (plan IS NULL OR plan IN ('claude-plan', 'chatgpt-plan'))`,
            '',
          ),
      );
      expect(baselineForm.trimEnd()).toBe(
        withoutDroppedTables(withoutPublications(generatedSection(committed))),
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
