import { z } from 'zod';
import { databasePoolSize } from '../../../env.schema.ts';

export const publisherConfigSchema = z
  .object({
    DATABASE_URL: z.url(),
    DATABASE_POOL_SIZE: databasePoolSize,
    DISPATCH_DATABASE_URL: z.url(),
    S3_ENDPOINT: z.url(),
    S3_REGION: z.string().default('us-east-1'),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
    S3_BUCKET: z.string().min(1).default('malm-local-evidence'),
    S3_PUBLICATION_BUCKET: z.string().min(1).default('malm-publications'),
  })
  .superRefine((config, context) => {
    if (config.S3_BUCKET === config.S3_PUBLICATION_BUCKET) {
      context.addIssue({
        code: 'custom',
        message: 'Use separate evidence/publication buckets.',
      });
    }
  });

export const pendingRowSchema = z.object({
  org_id: z.uuid(),
  evaluation_id: z.uuid(),
  execution_id: z.uuid(),
  request_id: z.uuid(),
});
