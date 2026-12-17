import { ApiError, type secretCreateSchema } from '@malm/contracts';
import { planAuthSchema } from '@malm/eval-contracts';
import type { z } from 'zod';

/** A plan login is a static secret named after its plan; a plan name takes no other use. */
export const requirePlanShape = (input: z.infer<typeof secretCreateSchema>) => {
  if (
    (input.use === 'plan') !== planAuthSchema.safeParse(input.name).success ||
    (input.use === 'plan' && input.auth.type !== 'static')
  ) {
    throw new ApiError({
      status: 400,
      code: 'SECRET_VALUE_INVALID',
      message:
        'A plan secret must be static and named claude-plan or chatgpt-plan; those names are for plan secrets only.',
      hint: 'Run malm ai-providers add <plan> to save a plan login.',
    });
  }
};
