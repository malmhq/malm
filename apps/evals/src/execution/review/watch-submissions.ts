import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import type { ReviewExecutionInput } from './review-runtime.schema.ts';
import { EvaluationError } from '../errors.ts';
import { reviewFailures } from './errors.ts';

/** Read only fixed filenames directly under the host-owned mount root. */
export const watchReviewSubmissions = async <Result>(
  directory: string,
  submissions: NonNullable<ReviewExecutionInput['submissions']>,
  completion: Promise<Result>,
): Promise<Result> => {
  const seen = new Set<number>();
  let finished = false;
  const terminal = completion.finally(() => {
    finished = true;
  });
  const scan = async () => {
    for (let index = 0; index < submissions.count; index++) {
      if (seen.has(index)) {
        continue;
      }
      const file = await open(
        join(directory, `submission-${String(index)}.json`),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      ).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') {
          return null;
        }
        throw error;
      });
      if (!file) {
        continue;
      }
      try {
        const metadata = await file.stat();
        if (!metadata.isFile() || metadata.size > 1024 * 1024) {
          throw new EvaluationError(reviewFailures.reviewSubmissionInvalidWatched);
        }
        const bytes = Buffer.alloc(metadata.size + 1);
        const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
        if (bytesRead !== metadata.size) {
          throw new EvaluationError(reviewFailures.reviewSubmissionChanged);
        }
        await submissions.onSubmission(index, bytes.subarray(0, bytesRead).toString('utf8'));
        seen.add(index);
      } finally {
        await file.close();
      }
    }
  };
  const monitor = async () => {
    while (!finished) {
      await scan();
      await setTimeout(200);
    }
    await scan();
  };
  const watching = monitor();
  try {
    const [result] = await Promise.all([terminal, watching]);
    return result;
  } catch (error) {
    finished = true;
    await watching.catch(() => undefined);
    throw error;
  }
};
