import { ApiError, parseJson } from '@malm/contracts';
import { chatgptPlanAuthJson } from '@malm/eval-contracts';
import type { z } from 'zod';
import {
  accessClaimsSchema,
  authorizationSchema,
  idClaimsSchema,
  pendingSchema,
  tokenResponseSchema,
  userCodeResponseSchema,
} from './openai-device.schema.ts';
import { parsedOr, providerRequest, type PlanProvider } from './plan-provider.ts';

/**
 * Codex's device sign-in (openai/codex, codex-rs/login/src/device_code_auth.rs), under Malm's own
 * user agent. The host and the page a person opens are fixed here.
 */
const origin = 'https://auth.openai.com';
/** The public client id of Codex, the only one that signs in to a ChatGPT plan. */
const clientId = 'app_EMoamEEZ73f0CkXaXp7hrann';

const openaiUnavailable = () =>
  new ApiError({
    status: 502,
    code: 'OPENAI_UNAVAILABLE',
    message: 'OpenAI could not be reached. Try again.',
  });

const call = async <T extends z.ZodType>(
  path: string,
  schema: T,
  request: Parameters<typeof providerRequest>[1],
) => {
  const { status, json } = await providerRequest(`${origin}${path}`, request, openaiUnavailable);
  if (status !== 200) {
    throw openaiUnavailable();
  }
  return parsedOr(schema, json, openaiUnavailable);
};

/** Reads claims of a token OpenAI just sent over TLS; its signature is not ours to check. */
const claims = <T extends z.ZodType>(token: string, schema: T) => {
  let payload: unknown;
  try {
    payload = parseJson(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));
  } catch {
    throw openaiUnavailable();
  }
  return parsedOr(schema, payload, openaiUnavailable);
};

const exchange = async (authorization: z.infer<typeof authorizationSchema>) => {
  const tokens = await call('/oauth/token', tokenResponseSchema, {
    form: {
      grant_type: 'authorization_code',
      code: authorization.authorization_code,
      redirect_uri: `${origin}/deviceauth/callback`,
      client_id: clientId,
      code_verifier: authorization.code_verifier,
    },
  });
  const account = claims(tokens.id_token, idClaimsSchema)['https://api.openai.com/auth'];
  const { exp } = claims(tokens.access_token, accessClaimsSchema);
  const planType = account.chatgpt_plan_type;
  const value = chatgptPlanAuthJson({
    accessToken: tokens.access_token,
    accountId: account.chatgpt_account_id,
    planType,
  });
  return { value, expiresAt: new Date(exp * 1000), planType };
};

/** ChatGPT: OpenAI sends no refusal, so a sign-in ends only approved or expired. */
export const chatgptProvider: PlanProvider = {
  start: async () => {
    const code = await call('/api/accounts/deviceauth/usercode', userCodeResponseSchema, {
      body: { client_id: clientId },
    });
    return {
      pending: JSON.stringify({
        device_auth_id: code.device_auth_id,
        user_code: code.user_code,
      }),
      user_code: code.user_code,
      verification_uri: `${origin}/codex/device`,
      expiresAt: new Date(code.expires_at),
      interval: code.interval,
    };
  },
  poll: async (pending) => {
    const { status, json } = await providerRequest(
      `${origin}/api/accounts/deviceauth/token`,
      { body: pendingSchema.parse(parseJson(pending)) },
      openaiUnavailable,
    );
    // As Codex reads it: not approved yet.
    if (status === 403 || status === 404) {
      return { status: 'pending', slowDown: false };
    }
    if (status !== 200) {
      throw openaiUnavailable();
    }
    const authorization = parsedOr(authorizationSchema, json, openaiUnavailable);
    return { status: 'approved', login: () => exchange(authorization) };
  },
};
