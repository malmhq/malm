import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import type { PlanAuth } from '@malm/eval-contracts';
import { planCredentials, planDisplayName } from '@malm/eval-contracts';
import type { Database } from '../../../database/connection.ts';
import { readCredentialsPayload } from '../../../secrets/encryption.ts';
import { secrets } from '../../database/tables/secrets.ts';
import { ControllerOperationError } from './diagnostics.ts';
import {
  preferredSecretFirst,
  readableSecrets,
  requireSecretCipher,
  type RunningTrial,
} from './model-secret.ts';

/** The file name one plan kind's login is staged under for the sandbox or reviewer. */
export const planLoginFileName = (plan: PlanAuth): string => planCredentials[plan].stagedFile;

/** Where one attempt, review or analysis keeps its staged login, under its own work directory. */
export const planLoginDirectory = (root: string): string => join(root, 'plan-login');

/** Delete the staged login once the child that read it has ended; a rerun stages it again. */
export const removePlanLogin = (root: string) =>
  rm(planLoginDirectory(root), { recursive: true, force: true });

const missingLogin = (plan: PlanAuth) =>
  new ControllerOperationError(
    'TRIAL_PLAN_SECRET_MISSING',
    `The ${planDisplayName(plan)} plan login this execution needs is not saved or is disabled.`,
    { hint: `Run malm ai-providers add ${plan}, then run it again.` },
  );

/** Where a run reads a plan login from: the organization's database and key file. */
export type PlanLoginSource = {
  pool: Database;
  keysFile: string | undefined;
  orgId: string;
  /** Set when a trial or its review reads the login. */
  running?: RunningTrial | undefined;
};

/** Read the organization's readable `plan` secret named after the plan, in its own scope. */
const readPlanLogin = async (
  plan: PlanAuth,
  { pool, keysFile, orgId, running }: PlanLoginSource,
) => {
  const row = await pool.transaction(async (client) => {
    await client.execute(sql`SELECT set_config('malm.org_id', ${orgId}, true)`);
    const [found] = await client
      .select()
      .from(secrets)
      .where(
        and(
          eq(secrets.org_id, orgId),
          eq(secrets.name, plan),
          eq(secrets.use, 'plan'),
          await readableSecrets(client, running),
        ),
      )
      .orderBy(...preferredSecretFirst)
      .limit(1);
    return found;
  });
  if (!row) {
    throw missingLogin(plan);
  }
  const { value } = readCredentialsPayload(await requireSecretCipher(keysFile), row);
  if (!value) {
    throw missingLogin(plan);
  }
  return value;
};

/** The login every sandbox receives for a plan agent, staged where the run owns it. */
export const deliveredPlanLogin = async ({
  plan,
  directory,
  ...source
}: PlanLoginSource & {
  plan: PlanAuth;
  directory: string;
}): Promise<{ plan: PlanAuth; file: string }> => ({
  plan,
  file: await stagePlanLogin({ plan, directory, ...source }),
});

/**
 * Write the organization's plan login into a controller directory so the sandbox or reviewer
 * reads a private file this run owns. Its owner calls `removePlanLogin` when the run ends.
 */
export const stagePlanLogin = async ({
  plan,
  directory,
  ...source
}: PlanLoginSource & {
  plan: PlanAuth;
  directory: string;
}): Promise<string> => {
  const login = await readPlanLogin(plan, source);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, planLoginFileName(plan));
  await writeFile(path, login, { mode: 0o600 });
  await chmod(path, 0o600);
  return path;
};
