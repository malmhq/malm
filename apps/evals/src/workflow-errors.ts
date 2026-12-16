import { codedFailure } from './coded-failure.ts';

export const workflowErrors = {
  environmentFileUnreadable: (path: string) =>
    codedFailure('readiness', {
      code: 'EVAL_ENVIRONMENT_FILE_UNREADABLE',
      message: `Cannot read ${path}. Use a regular readable file smaller than 1 MiB; symlinks are not supported.`,
      hint: 'Replace the environment file with a regular readable file smaller than 1 MiB, then retry.',
    }),
};
