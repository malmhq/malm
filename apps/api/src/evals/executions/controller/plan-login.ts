import { constants } from 'node:fs';
import { chmod, mkdir, open, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { PlanAuth } from '@malm/eval-contracts';
import { ControllerOperationError } from './diagnostics.ts';

/** A plan login is one private file; larger is not a login. */
const maximumLoginBytes = 64 * 1024;

/** The file name the CLI writes for one plan kind under `MALM_HOME/server/plan-secrets`. */
export const planLoginFileName = (plan: PlanAuth): string =>
  plan === 'claude-plan' ? 'claude-token' : 'chatgpt-auth.json';

/** The same MALM_HOME the CLI wrote to; Compose mounts it at this absolute path. */
export const controllerMalmHome = (): string =>
  resolve(process.env['MALM_HOME'] ?? join(homedir(), '.malm'));

/** The CLI's per-execution login file, named from the execution id the CLI received. */
export const cliPlanLoginPath = (plan: PlanAuth, executionId: string): string =>
  join(controllerMalmHome(), 'server', 'plan-secrets', `${executionId}.${planLoginFileName(plan)}`);

const missingLogin = (plan: PlanAuth) =>
  new ControllerOperationError(
    'TRIAL_PLAN_SECRET_MISSING',
    `The ${plan === 'claude-plan' ? 'Claude' : 'ChatGPT'} plan login this execution needs is not on this machine.`,
  );

const invalidLogin = (plan: PlanAuth) =>
  new ControllerOperationError(
    'TRIAL_PLAN_SECRET_INVALID',
    `The ${plan === 'claude-plan' ? 'Claude' : 'ChatGPT'} plan login this execution needs is not a private regular file with content.`,
  );

/** Read the CLI-owned login without following links: one private regular file only. */
const readPlanLogin = async (plan: PlanAuth, path: string): Promise<string> => {
  const handle = await open(
    path,
    process.platform === 'win32' ? 'r' : constants.O_RDONLY | constants.O_NOFOLLOW,
  ).catch(() => {
    throw missingLogin(plan);
  });
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size === 0 || info.size > maximumLoginBytes) {
      throw invalidLogin(plan);
    }
    return await handle.readFile('utf8');
  } finally {
    await handle.close();
  }
};

/**
 * Copy the execution's CLI-owned plan login into a controller directory so the
 * sandbox or reviewer reads a private file this run owns. The copy is removed
 * with the run directory.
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
