import { z } from 'zod';

/** One credential row of a 2.x sign-in, picked with json_extract. */
export const credentialRowSchema = z.object({
  type: z.string().nullish(),
  access: z.string().nullish(),
  refresh: z.string().nullish(),
  expires: z.number().nullish(),
  server: z.string().nullish(),
  workspace: z.string().nullish(),
});

/** OpenCode 1.x `auth.json`: only the `opencode-go` entry is read. */
export const authFileSchema = z.looseObject({
  'opencode-go': z.looseObject({ type: z.string(), key: z.string().optional() }).optional(),
});

/** The login Malm saves: a 2.x sign-in with its refresh token, or a 1.x Go key. */
const signInLoginSchema = z.strictObject({
  kind: z.literal('sign-in'),
  access: z.string().min(1),
  refresh: z.string().min(1),
  expires_at: z.number(),
  workspace: z.string().min(1).nullable(),
});
const keyLoginSchema = z.strictObject({ kind: z.literal('key'), key: z.string().min(1) });
export const savedLoginSchema = z.discriminatedUnion('kind', [signInLoginSchema, keyLoginSchema]);
export type SavedLogin = z.infer<typeof savedLoginSchema>;

/** OpenCode's refresh answer; `expires_in` is seconds. */
export const refreshAnswerSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().positive(),
  org_id: z.string().nullish(),
});
