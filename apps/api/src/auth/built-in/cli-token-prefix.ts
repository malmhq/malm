/**
 * Neither prefix starts with `malm_` (organization API keys), so the request hook can
 * route a credential before any database read.
 */
export const CLI_ACCESS_TOKEN_PREFIX = 'mcli_at_';
export const CLI_REFRESH_TOKEN_PREFIX = 'mcli_rt_';

/**
 * Only an access token with the OAuth header is a request credential, so the hook refuses
 * every other built-in credential without calling a verifier.
 */
export const isBuiltInCliCredential = (secret: string) =>
  secret.startsWith(CLI_ACCESS_TOKEN_PREFIX) || secret.startsWith(CLI_REFRESH_TOKEN_PREFIX);
