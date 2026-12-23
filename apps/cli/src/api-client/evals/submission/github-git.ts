import { readFile } from 'node:fs/promises';
import { parseJson } from '@malm/contracts';
import { branchSchema, commitSchema } from '@malm/eval-contracts';
import { githubEventSchema } from './submission.schema.ts';

const pullRequestHead = async (path: string | undefined) => {
  try {
    return githubEventSchema.parse(parseJson(await readFile(path ?? '', 'utf8'))).pull_request.head;
  } catch {
    return;
  }
};

/** On pull request events GITHUB_SHA is not the head commit; only the event payload names it. */
const readGitHub = async (
  env: NodeJS.ProcessEnv,
): Promise<{ commit?: string | undefined; branch?: string | undefined }> => {
  if (env['GITHUB_EVENT_NAME']?.startsWith('pull_request')) {
    const head = await pullRequestHead(env['GITHUB_EVENT_PATH']);
    return {
      commit: head?.sha ?? '',
      branch: env['GITHUB_HEAD_REF'] || head?.ref,
    };
  }
  return {
    commit: env['GITHUB_SHA'],
    branch: env['GITHUB_REF_TYPE'] === 'branch' ? env['GITHUB_REF_NAME'] : undefined,
  };
};

const gitSchemas = { commit: commitSchema, branch: branchSchema };

const checkDetected = (name: keyof typeof gitSchemas, value: string) => {
  const parsed = gitSchemas[name].safeParse(value);
  if (parsed.success) {
    return { git: { [name]: parsed.data }, warnings: [] };
  }
  const reason = value
    ? parsed.error.issues[0]?.message
    : 'The pull request event payload could not be read.';
  return { git: {}, warnings: [`Skipped the detected ${name}: ${reason ?? 'It is not valid.'}`] };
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
