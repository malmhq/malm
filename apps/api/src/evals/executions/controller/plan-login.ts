import { constants } from 'node:fs';
import { access, chmod, mkdir, open, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { setTimeout } from 'node:timers/promises';
import { join, resolve } from 'node:path';
import type { PlanAuth } from '@malm/eval-contracts';
import { planCredentials, planDisplayName } from '@malm/eval-contracts';
import { ControllerOperationError } from './diagnostics.ts';

/** A plan login is one private file; larger is not a login. */
const maximumLoginBytes = 64 * 1024;

/** The file name the CLI writes for one plan kind under `MALM_HOME/server/plan-secrets`. */
export const planLoginFileName = (plan: PlanAuth): string => planCredentials[plan].stagedFile;

/** Where one attempt, review or analysis keeps its staged login, under its own work directory. */
export const planLoginDirectory = (root: string): string => join(root, 'plan-login');

/** Delete the staged login once the child that read it has ended; a rerun stages it again. */
export const removePlanLogin = (root: string) =>
  rm(planLoginDirectory(root), { recursive: true, force: true });

/** The same MALM_HOME the CLI wrote to; Compose mounts it at this absolute path. */
export const controllerMalmHome = (): string =>
  resolve(process.env['MALM_HOME'] ?? join(homedir(), '.malm'));

/** The CLI's per-execution login file, named from the execution id the CLI received. */
export const cliPlanLoginPath = (plan: PlanAuth, executionId: string): string =>
  join(controllerMalmHome(), 'server', 'plan-secrets', `${executionId}.${planLoginFileName(plan)}`);

const missingLogin = (plan: PlanAuth) =>
  new ControllerOperationError(
    'TRIAL_PLAN_SECRET_MISSING',
    `The ${planDisplayName(plan)} plan login this execution needs is not on this machine.`,
  );

const invalidLogin = (plan: PlanAuth) =>
  new ControllerOperationError(
    'TRIAL_PLAN_SECRET_INVALID',
    `The ${planDisplayName(plan)} plan login this execution needs is not a private regular file with content.`,
  );

/** A login file only its owner may read: a regular private file, not a link. */
const isPrivateRegularFile = (info: { isFile: () => boolean; size: number; mode: number }) =>
  info.isFile() && info.size > 0 && info.size <= maximumLoginBytes && (info.mode & 0o077) === 0;

/** Read the CLI-owned login without following links: one private regular file only. */
const readPlanLogin = async (plan: PlanAuth, path: string): Promise<string> => {
  const handle = await open(
    path,
    process.platform === 'win32' ? 'r' : constants.O_RDONLY | constants.O_NOFOLLOW,
  ).catch(() => {
    throw missingLogin(plan);
  });
  try {
    if (!isPrivateRegularFile(await handle.stat())) {
      throw invalidLogin(plan);
    }
    return await handle.readFile('utf8');
  } finally {
    await handle.close();
  }
};

/** The CLI writes the login after the API accepts the execution; wait for that handoff. */
const planLoginWaitAttempts = 100;
const planLoginWaitDelayMs = 100;

const waitForCliPlanLogin = async (plan: PlanAuth, executionId: string) => {
  const path = cliPlanLoginPath(plan, executionId);
  for (let attempt = 0; attempt < planLoginWaitAttempts; attempt += 1) {
    try {
      await access(path);
      return;
    } catch {
      await setTimeout(planLoginWaitDelayMs);
    }
  }
};

/** The login every sandbox receives for a plan agent, staged where the run owns it. */
export const deliveredPlanLogin = async ({
  plan,
  executionId,
  directory,
}: {
  plan: PlanAuth;
  executionId: string;
  directory: string;
}): Promise<{ plan: PlanAuth; file: string }> => {
  await waitForCliPlanLogin(plan, executionId);
  return { plan, file: await stagePlanLogin({ plan, executionId, directory }) };
};

/**
 * Copy the execution's CLI-owned plan login into a controller directory so the
 * sandbox or reviewer reads a private file this run owns. Its owner calls
 * `removePlanLogin` when the run ends.
 */
export const stagePlanLogin = async ({
  plan,
  executionId,
  directory,
}: {
  plan: PlanAuth;
  executionId: string;
  directory: string;
}): Promise<string> => {
  const login = await readPlanLogin(plan, cliPlanLoginPath(plan, executionId));
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, planLoginFileName(plan));
  await writeFile(path, login, { mode: 0o600 });
  await chmod(path, 0o600);
  return path;
};
