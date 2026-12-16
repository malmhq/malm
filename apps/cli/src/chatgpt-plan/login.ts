import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { tryParseJson } from '@malm/contracts';
import { errorCode } from '@malm/os-compat';
import { CliError, cliErrors } from '../errors.ts';
import { accessClaimsSchema, hostAuthSchema } from './login.schema.ts';

/** A plan run needs this much access-token lifetime left; Codex refreshes only in its last 5 minutes. */
export const chatgptLoginMinimumLifetimeMs = 12 * 60 * 60 * 1000;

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
 * The host's Codex ChatGPT login, when its access token outlives a plan run.
 * The CLI never refreshes it: Codex rotates the refresh token on refresh, so
 * only the host `codex` may do that.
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
  if (claims.exp * 1000 - now < chatgptLoginMinimumLifetimeMs) {
    throw new CliError({
      code: 'CHATGPT_PLAN_LOGIN_STALE',
      message:
        'The ChatGPT login on this machine expires within 12 hours, too soon for a plan run.',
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
 * The `auth.json` a plan trial's Codex reads: the access token and account id
 * only. The refresh token is empty, which the pinned Codex accepts, so a trial
 * cannot refresh or rotate the host login. The id token is unsigned and carries
 * only the account claims Codex reads from it; Codex refuses an empty signature part.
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

/**
 * Whether this machine has a ChatGPT login a plan run can use. A missing,
 * malformed or about-to-expire login reads as "no plan" during selection; the
 * submit that then runs on an API key never needs the login.
 */
export const chatgptPlanAvailable = async (): Promise<boolean> => {
  try {
    await readChatgptLogin();
    return true;
  } catch (error) {
    if (
      error instanceof CliError &&
      (error.code === 'CHATGPT_PLAN_LOGIN_MISSING' || error.code === 'CHATGPT_PLAN_LOGIN_STALE')
    ) {
      return false;
    }
    throw error;
  }
};
