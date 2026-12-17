import { ApiError, parseJson, type secretCreateSchema } from '@malm/contracts';
import { opencodeGoPlanValueSchema, planAuthSchema } from '@malm/eval-contracts';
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
        'A plan secret must be static and named claude-plan, chatgpt-plan or opencode-go-plan; those names are for plan secrets only.',
      hint: 'Run malm ai-providers add <plan> to save a plan login.',
    });
  }
};

const valueRules: Record<string, { valid: (value: string) => boolean; message: string }> = {
  'chatgpt-plan': {
    valid: isChatgptPlanLogin,
    message:
      'A chatgpt-plan secret must be the ChatGPT login with an access token, an account id and an empty refresh token.',
  },
  'opencode-go-plan': {
    valid: (value: string) => opencodeGoPlanValueSchema.safeParse(value).success,
    message:
      'An opencode-go-plan secret must be a Go API key or an access token, then an optional workspace id and expiry, one per line, and never a refresh token.',
  },
};

/** A `chatgpt-plan` or `opencode-go-plan` value must be that login, so a refresh token never reaches the server. */
export const requirePlanValue = (name: string, value: string | undefined) => {
  const rule = Object.hasOwn(valueRules, name) ? valueRules[name] : undefined;
  if (!rule || value === undefined || rule.valid(value)) {
    return;
  }
  throw new ApiError({
    status: 400,
    code: 'SECRET_VALUE_INVALID',
    message: rule.message,
    hint: `Run malm ai-providers add ${name} to save the login.`,
  });
};
