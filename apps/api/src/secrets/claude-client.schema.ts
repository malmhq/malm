import { z } from 'zod';
import { blankIsUnset } from '../env.schema.ts';

const httpsUrl = (name: string) =>
  z.url({ protocol: /^https$/u, error: `${name} must be an https URL.` });

const isHttpsOrigin = (value: string) => {
  const url = URL.parse(value);
  return url?.protocol === 'https:' && url.origin === value;
};

/**
 * The OAuth client for signing in to a Claude plan. Claude plan sign-in is on
 * when all five are set and off when none is; there are no defaults. Blank means unset.
 */
export const claudeClientShape = {
  CLAUDE_PLAN_CLIENT_ID: blankIsUnset(z.string().min(1)),
  /** Space-separated; what running Claude Code on the person's plan needs. */
  CLAUDE_PLAN_SCOPE: blankIsUnset(z.string().min(1)),
  /** RFC 8628 device authorization and token endpoints. */
  CLAUDE_PLAN_DEVICE_AUTHORIZATION_URL: blankIsUnset(
    httpsUrl('CLAUDE_PLAN_DEVICE_AUTHORIZATION_URL'),
  ),
  CLAUDE_PLAN_TOKEN_URL: blankIsUnset(httpsUrl('CLAUDE_PLAN_TOKEN_URL')),
  /** The only origin a verification link may point at. */
  CLAUDE_PLAN_VERIFICATION_ORIGIN: blankIsUnset(
    z.string().refine(isHttpsOrigin, {
      error: 'CLAUDE_PLAN_VERIFICATION_ORIGIN must be an https origin with no path.',
    }),
  ),
};

type ClaudeClientConfig = {
  [Name in keyof typeof claudeClientShape]?: string | undefined;
};

const names = [
  'CLAUDE_PLAN_CLIENT_ID',
  'CLAUDE_PLAN_SCOPE',
  'CLAUDE_PLAN_DEVICE_AUTHORIZATION_URL',
  'CLAUDE_PLAN_TOKEN_URL',
  'CLAUDE_PLAN_VERIFICATION_ORIGIN',
] as const satisfies readonly (keyof typeof claudeClientShape)[];

/** A partial set is a startup error that names each missing setting. */
export const checkClaudeClient = (config: ClaudeClientConfig, context: z.RefinementCtx) => {
  const missing = names.filter((name) => config[name] === undefined);
  if (missing.length === names.length) {
    return;
  }
  for (const name of missing) {
    context.addIssue({
      code: 'custom',
      path: [name],
      message: `Set all of ${names.join(', ')} or none of them; ${name} is missing.`,
    });
  }
};

export type ClaudeClient = {
  clientId: string;
  scope: string;
  deviceAuthorizationUrl: string;
  tokenUrl: string;
  verificationOrigin: string;
};

/** The client when all five are set; `checkClaudeClient` already refused a partial set. */
export const claudeClientSettings = (config: ClaudeClientConfig): ClaudeClient | undefined => {
  const { CLAUDE_PLAN_CLIENT_ID: clientId, CLAUDE_PLAN_SCOPE: scope } = config;
  const { CLAUDE_PLAN_DEVICE_AUTHORIZATION_URL: deviceAuthorizationUrl } = config;
  const { CLAUDE_PLAN_TOKEN_URL: tokenUrl } = config;
  const { CLAUDE_PLAN_VERIFICATION_ORIGIN: verificationOrigin } = config;
  return clientId && scope && deviceAuthorizationUrl && tokenUrl && verificationOrigin
    ? { clientId, scope, deviceAuthorizationUrl, tokenUrl, verificationOrigin }
    : undefined;
};
