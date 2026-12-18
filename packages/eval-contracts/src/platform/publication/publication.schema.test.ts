import { expect, test } from 'vitest';
import { executionVisibilityRequestSchema } from './publication.schema.ts';

test('the visibility switch accepts public and private only', () => {
  expect(executionVisibilityRequestSchema.parse({ visibility: 'public' })).toStrictEqual({
    visibility: 'public',
  });
  expect(executionVisibilityRequestSchema.safeParse({ visibility: 'unlisted' }).success).toBe(
    false,
  );
  expect(
    executionVisibilityRequestSchema.safeParse({ visibility: 'private', slug: 'x' }).success,
  ).toBe(false);
});
