import { codedFailure } from './coded-failure.ts';

export const workflowErrors = {
  environmentFileUnreadable: (path: string) => ({
    ...codedFailure('readiness', {
      code: 'EVAL_ENVIRONMENT_FILE_UNREADABLE',
      message: 'The evaluation .env file could not be read.',
      hint: 'Use a regular readable .env file beside eval.json, smaller than 1 MiB. Symlinks are not supported. Correct permissions or the file and retry setup.',
    }),
    context: { path },
  }),
};
