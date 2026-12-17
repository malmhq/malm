import type { z } from 'zod';
import type { accountOptionsSchema } from '../account.schema.ts';
import type { OutputMode } from '../../presentation.ts';

export type EvaluationCommandContext = {
  account: () => z.infer<typeof accountOptionsSchema>;
  mode: () => OutputMode;
  packageRoot: string;
};
