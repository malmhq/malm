import { ApiError, parseJson, type secretCreateSchema } from '@malm/contracts';
import { planAuthSchema } from '@malm/eval-contracts';
import type { z } from 'zod';
import { chatgptPlanLoginSchema } from './plan-secret.schema.ts';

const isChatgptPlanLogin = (value: string) => {
  try {
    return chatgptPlanLoginSchema.safeParse(parseJson(value)).success;
  } catch {
    return false;
  }
};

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

/** A `chatgpt-plan` value must be that login, so a refresh token never reaches the server. */
export const requirePlanValue = (name: string, value: string | undefined) => {
  if (name !== 'chatgpt-plan' || value === undefined) {
    return;
  }
  if (!isChatgptPlanLogin(value)) {
    throw new ApiError({
      status: 400,
      code: 'SECRET_VALUE_INVALID',
      message:
        'A chatgpt-plan secret must be the ChatGPT login with an access token, an account id and an empty refresh token.',
      hint: 'Run malm ai-providers add chatgpt-plan to save the login.',
    });
  }
};
