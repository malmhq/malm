import { z } from 'zod';
import { inputPathSchema, sha256Schema } from '@malm/eval-contracts';
export const reviewStateReferenceSchema = z
  .object({ path: inputPathSchema, sha256: sha256Schema })
  .strict();
