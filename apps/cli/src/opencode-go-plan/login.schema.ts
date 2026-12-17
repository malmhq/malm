import { z } from 'zod';

/** Only the fields a login needs, picked with json_extract; the refresh token is never selected. */
export const credentialRowSchema = z.object({
  type: z.string().nullish(),
  key: z.string().nullish(),
  access: z.string().nullish(),
  expires: z.number().nullish(),
  server: z.string().nullish(),
  workspace: z.string().nullish(),
});

/** OpenCode 1.x Console login: `account` joined to the active `account_state` row. */
export const accountRowSchema = z.object({
  access_token: z.string().nullish(),
  token_expiry: z.number().nullish(),
  url: z.string().nullish(),
  workspace: z.string().nullish(),
});

/** OpenCode 1.x `auth.json`: only the `opencode-go` entry is read. */
export const authFileSchema = z.looseObject({
  'opencode-go': z.looseObject({ type: z.string(), key: z.string().optional() }).optional(),
});
