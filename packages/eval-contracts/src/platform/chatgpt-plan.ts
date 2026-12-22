export type ChatgptLogin = { accessToken: string; accountId: string; planType: string | undefined };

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
