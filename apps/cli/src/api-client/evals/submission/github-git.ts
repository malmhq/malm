import { readFile } from 'node:fs/promises';
import { parseJson } from '@malm/contracts';
import { branchSchema, commitSchema } from '@malm/eval-contracts';
import { githubEventSchema } from './submission.schema.ts';

/** A value GitHub Actions names and where it came from, or why it is not recorded. */
type Detected = { value: string; from: string } | { skipped: string } | undefined;

const variable = (env: NodeJS.ProcessEnv, name: string): Detected => {
  const value = env[name];
  return value === undefined ? undefined : { value, from: name };
};

const readPullRequest = async (path: string | undefined) => {
  try {
    return githubEventSchema.parse(parseJson(await readFile(path ?? '', 'utf8'))).pull_request;
  } catch {
    return;
  }
};

/** On pull request events GITHUB_SHA is not the head commit; only the event payload names it. */
const readGitHubPullRequest = async (env: NodeJS.ProcessEnv) => {
  const pull = await readPullRequest(env['GITHUB_EVENT_PATH']);
  const headRef = variable(env, 'GITHUB_HEAD_REF');
  const branch: Detected = env['GITHUB_HEAD_REF']
    ? headRef
    : pull && { value: pull.head.ref, from: 'pull_request.head.ref' };
  if (!pull) {
    const skipped = 'the event payload at GITHUB_EVENT_PATH could not be read';
    return { commit: { skipped }, branch };
  }
  const commit: Detected = { value: pull.head.sha, from: 'pull_request.head.sha' };
  // A fork's `main` must never become the base for this repository's `main`.
  const fork = pull.head.repo?.full_name !== pull.base?.repo?.full_name;
  return { commit, branch: fork ? { skipped: 'the pull request is from a fork' } : branch };
};

const readGitHub = async (
  env: NodeJS.ProcessEnv,
): Promise<{ commit?: Detected; branch?: Detected }> => {
  if (env['GITHUB_EVENT_NAME']?.startsWith('pull_request')) {
    return readGitHubPullRequest(env);
  }
  return {
    commit: variable(env, 'GITHUB_SHA'),
    branch: env['GITHUB_REF_TYPE'] === 'branch' ? variable(env, 'GITHUB_REF_NAME') : undefined,
  };
};

const gitSchemas = { commit: commitSchema, branch: branchSchema };

const skip = (name: keyof typeof gitSchemas, reason: string) => ({
  git: {},
  warnings: [`Skipped the detected ${name}: ${reason}`],
});

const checkDetected = (name: keyof typeof gitSchemas, detected: NonNullable<Detected>) => {
  if ('skipped' in detected) {
    return skip(name, `${detected.skipped}.`);
  }
  const { value, from } = detected;
  const parsed = gitSchemas[name].safeParse(value);
  if (parsed.success) {
    return { git: { [name]: parsed.data }, warnings: [] };
  }
  return skip(
    name,
    value ? `${from} is not valid. ${parsed.error.issues[0]?.message ?? ''}` : `${from} is empty.`,
  );
};

/**
 * The commit and branch GitHub Actions names, for those no flag gave. A value that cannot be
 * recorded is left out with a warning: detection never stops a run.
 */
export const detectGit = async (
  given: { commit?: string | undefined; branch?: string | undefined },
  env: NodeJS.ProcessEnv,
) => {
  const detected = env['GITHUB_ACTIONS'] === 'true' ? await readGitHub(env) : {};
  const checked = (['commit', 'branch'] as const).flatMap((name) => {
    const value = detected[name];
    return given[name] === undefined && value !== undefined ? [checkDetected(name, value)] : [];
  });
  const git: { commit?: string; branch?: string } = {};
  for (const result of checked) {
    Object.assign(git, result.git);
  }
  return { git, warnings: checked.flatMap((result) => result.warnings) };
};
