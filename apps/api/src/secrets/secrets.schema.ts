import { z } from 'zod';
import { secretValueSchema, secretHttpsUrlSchema } from '@malm/contracts';
/** The addresses of a create request, before the body schema checks their shape. */
export const typedAddressesSchema = z.object({
  destinations: z.array(z.string()).default([]),
  auth: z.object({ issuer: z.string().optional(), resource: z.string().optional() }).default({}),
});
export const keyFileSchema = z.strictObject({
  active: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/u),
  keys: z.record(z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/u), z.string().regex(/^[a-f0-9]{64}$/u)),
});
/** A static secret's one value, or an OAuth client secret, beside OAuth's own state. */
export const credentialsPayloadSchema = z.strictObject({
  value: secretValueSchema.optional(),
  history: z.array(secretValueSchema).max(128),
  authorization: z
    .strictObject({
      issuer: secretHttpsUrlSchema,
      client_id: z.string().min(1).max(512),
      client_auth: z.enum(['none', 'client_secret_basic', 'client_secret_post']),
      client_secret: secretValueSchema.optional(),
      scopes: z.array(z.string()).max(32),
      metadata: z.json(),
    })
    .optional(),
  oauth: z
    .strictObject({
      access_token: secretValueSchema.optional(),
      refresh_token: secretValueSchema.optional(),
      expires_at: z.number().optional(),
      session: z
        .strictObject({
          /** Who started a browser sign-in; only they may finish it. */
          user_id: z.string().max(256).optional(),
          nonce: z.string().max(256).optional(),
          verifier: z.string().max(256).optional(),
          device_code: secretValueSchema.optional(),
          expires_at: z.number(),
          next_poll_at: z.number().optional(),
          interval_seconds: z.number().int().min(1).max(3600).optional(),
        })
        .optional(),
    })
    .optional(),
});
export const oauthStateSchema = z.strictObject({
  org_id: z.string(),
  /** Who started the sign-in, and the Better Auth session of their browser. */
  user_id: z.string().min(1).max(256),
  session_id: z.string().min(1).max(256),
  id: z.string(),
  revision: z.number().int().positive(),
  nonce: z.string(),
  expires_at: z.number(),
});
export const oauthConsentParamsSchema = z.object({ orgId: z.uuid(), secretId: z.uuid() });
export const oauthWireStateSchema = z.strictObject({
  key_id: z.string(),
  encrypted_token: z.string().max(8192),
});
