import { z } from 'zod';

/** The Codex login a `chatgpt-plan` secret holds; only the access token matters here. */
export const chatgptLoginSchema = z.object({ tokens: z.object({ access_token: z.string() }) });

export const accessTokenClaimsSchema = z.object({ exp: z.number() });
