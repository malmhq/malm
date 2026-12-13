import { constants } from 'node:fs';
import { chmod, mkdir, open, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { dockerSandboxProvider } from '@malm/contracts';
import type { PlanAuth } from '@malm/eval-contracts';
import { planDisplayName } from '@malm/eval-contracts';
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
    `The ${planDisplayName(plan)} plan login this execution needs is not on this machine.`,
  );

const invalidLogin = (plan: PlanAuth) =>
  new ControllerOperationError(
    'TRIAL_PLAN_SECRET_INVALID',
    `The ${planDisplayName(plan)} plan login this execution needs is not a private regular file with content.`,
  );

/** A login file only this user may read: a regular private file, not a link. */
const isPrivateRegularFile = (info: {
  isFile: () => boolean;
  size: number;
  mode: number;
  uid: number;
}) => {
  const uid = process.getuid?.();
  return (
    info.isFile() &&
    info.size > 0 &&
    info.size <= maximumLoginBytes &&
    (info.mode & 0o077) === 0 &&
    (uid === undefined || info.uid === uid)
  );
};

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

/** Kubernetes mounts a Claude plan Secret; it has no ChatGPT login to mount. */
export const kubernetesPlanRefusal = (plan: PlanAuth | null | undefined) =>
  plan === 'chatgpt-plan'
    ? new ControllerOperationError(
        'SANDBOX_FEATURE_UNSUPPORTED',
        'A ChatGPT plan run needs the local Docker sandbox; a Kubernetes run is not supported yet.',
        {
          hint: 'Add an OpenAI model secret with malm secrets add openai --use model, then retry the execution on an API key.',
        },
      )
    : undefined;

/**
 * The login a run delivers: only local Docker uploads one; Kubernetes keeps the
 * Claude plan Secret, and a provider refuses a plan before this point.
 */
export const deliveredPlanLogin = async ({
  plan,
  provider,
  executionId,
  directory,
}: {
  plan: PlanAuth | null | undefined;
  provider: string | undefined;
  executionId: string;
  directory: string;
}): Promise<{ plan: PlanAuth; file: string } | undefined> => {
  if (!plan) {
    return undefined;
  }
  if (provider === undefined) {
    const refusal = kubernetesPlanRefusal(plan);
    if (refusal) {
      throw refusal;
    }
    return undefined;
  }
  if (provider !== dockerSandboxProvider) {
    return undefined;
  }
  return { plan, file: await stagePlanLogin({ plan, executionId, directory }) };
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
