export const idSentinel = 'id-signature-sentinel';
export const deviceCode = 'device-code-sentinel';
export const refreshToken = 'refresh-token-sentinel';
const jwt = (claims: object, signature: string) =>
  `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${signature}`;
export const expiry = Math.floor(Date.now() / 1000) + 10 * 86_400;
export const chatgptAccess = jwt({ exp: expiry }, 'chatgpt-access-sentinel');

/** What the fake OpenAI answers to the next poll, and what it was sent. */
export const openai: { status: number; planType: string | undefined; agents: string[] } = {
  status: 403,
  planType: 'plus',
  agents: [],
};

export const openaiAnswers: Record<string, () => Response> = {
  '/api/accounts/deviceauth/usercode': () =>
    Response.json({
      device_auth_id: deviceCode,
      user_code: 'GPT4-CODE',
      interval: '1',
      expires_at: new Date(Date.now() + 900_000).toISOString(),
    }),
  '/api/accounts/deviceauth/token': () =>
    openai.status === 200
      ? Response.json({ authorization_code: 'auth-code', code_verifier: 'verifier' })
      : Response.json({ error: { code: 'whatever' } }, { status: openai.status }),
  '/oauth/token': () =>
    Response.json({
      id_token: jwt(
        {
          'https://api.openai.com/auth': {
            chatgpt_account_id: 'account_1',
            chatgpt_plan_type: openai.planType,
          },
        },
        idSentinel,
      ),
      access_token: chatgptAccess,
      refresh_token: refreshToken,
    }),
};
