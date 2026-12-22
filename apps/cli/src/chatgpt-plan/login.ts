import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { tryParseJson } from '@malm/contracts';
import { errorCode } from '@malm/os-compat';
import { CliError, cliErrors } from '../errors.ts';
import { accessClaimsSchema, hostAuthSchema } from './login.schema.ts';

export type ChatgptLogin = { accessToken: string; accountId: string; planType: string | undefined };

const loginHint = 'Run codex login and sign in with ChatGPT, then run the same command again.';

const loginMissing = (message: string) =>
  new CliError({ code: 'CHATGPT_PLAN_LOGIN_MISSING', message, hint: loginHint });

const codexHome = (): string => process.env['CODEX_HOME'] ?? join(homedir(), '.codex');

const decodeClaims = (token: string) => {
  const claims = accessClaimsSchema.safeParse(
    tryParseJson(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')),
  );
  return claims.success ? claims.data : undefined;
};

/**
 * The host's Codex ChatGPT login while its access token is valid. Never refreshed here: Codex rotates
 * the refresh token, so only host `codex` may refresh.
 */
export const readChatgptLogin = async (now = Date.now()): Promise<ChatgptLogin> => {
  const path = join(codexHome(), 'auth.json');
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') {
      throw cliErrors.planLoginUnreadable(path, errorCode(error));
    }
    throw loginMissing(`No Codex login was found at ${path}.`);
  }
  const parsed = hostAuthSchema.safeParse(tryParseJson(text));
  if (!parsed.success) {
    throw loginMissing(`The Codex login at ${path} is not a ChatGPT login.`);
  }
  const { access_token: accessToken, account_id: accountId } = parsed.data.tokens;
  const claims = decodeClaims(accessToken);
  if (!claims) {
    throw loginMissing(`The Codex login at ${path} has an access token this CLI cannot read.`);
  }
  if (claims.exp * 1000 <= now) {
    throw new CliError({
      code: 'CHATGPT_PLAN_LOGIN_STALE',
      message: 'The ChatGPT login on this machine has expired.',
      hint: loginHint,
      details: { expires_at: new Date(claims.exp * 1000).toISOString() },
    });
  }
  return {
    accessToken,
    accountId,
    planType: claims['https://api.openai.com/auth']?.chatgpt_plan_type,
  };
};

/**
 * The `auth.json` a plan trial's Codex reads. The empty refresh token stops it rotating the host
 * login; the unsigned id token needs a non-empty signature part.
 */
export const chatgptPlanAuthJson = (login: ChatgptLogin): string => {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const idToken = `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    'https://api.openai.com/auth': {
      chatgpt_account_id: login.accountId,
      ...(login.planType ? { chatgpt_plan_type: login.planType } : {}),
    },
  })}.unsigned`;
  return JSON.stringify({
    auth_mode: 'chatgpt',
    OPENAI_API_KEY: null,
    tokens: {
      id_token: idToken,
      access_token: login.accessToken,
      refresh_token: '',
      account_id: login.accountId,
    },
    last_refresh: new Date().toISOString(),
  });
};
