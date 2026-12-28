import { z } from 'zod';
import { apiKeySchema } from '../api-client/account.schema.ts';

/** Result of one spawned process; stdout and stderr are captured, never echoed. */
export const processResultSchema = z.object({
  code: z.number().int(),
  stdout: z.string(),
  stderr: z.string(),
});

/** The first admin's identity. Never a password. */
export const serverAdminSchema = z.strictObject({
  email: z.email().max(320),
  name: z.string().min(1).max(200),
  org: z.string().min(1).max(200),
  slug: z
    .string()
    .min(1)
    .max(50)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u)
    .optional(),
});

export const publishAddressSchema = z.ipv4();

/** The compose record: Malm's services on the user's Docker. */
export const composeServerStateSchema = z.strictObject({
  schema_version: z.literal(2),
  runtime: z.literal('compose'),
  // `in_progress` is written before the project starts, so `down` and a rerun
  // of a failed `up` can act on it.
  status: z.enum(['in_progress', 'ready']),
  port: z.number().int().min(1024).max(65535),
  origin: z.url(),
  // Set only when the operator gave the server an address other than `origin`.
  public_origin: z.url().optional(),
  // Set only when the port is published beyond loopback.
  publish_address: publishAddressSchema.optional(),
  profile: z.literal('local'),
  admin: serverAdminSchema.optional(),
  // The images this install runs, so `down --remove-images` deletes what it
  // pulled or built and nothing else. The record never holds credentials.
  images: z
    .strictObject({
      api: z.string().min(1),
      controller: z.string().min(1),
      compute: z.string().min(1),
    })
    .optional(),
});

export type ComposeServerState = z.infer<typeof composeServerStateSchema>;

/** The CLI-owned record of the local server: how it runs, and its `local` profile. */
export type ServerState = ComposeServerState;

export const serverUpOptionsSchema = z.object({
  source: z.string().min(1).optional(),
  port: z.coerce.number().int().min(1024).max(65535).default(3100),
  portExplicit: z.boolean().default(false),
  publicOrigin: z.string().min(1).optional(),
  publishAddress: z.string().min(1).optional(),
});

/** The one JSON line `create-admin` prints. `passwordSet` is false when the admin already had a sign-in. */
export const adminCreateResultSchema = z.looseObject({
  command: z.literal('create-admin'),
  organization: z.looseObject({ id: z.uuid() }),
  passwordSet: z.boolean(),
  apiKey: apiKeySchema,
});

/** The one JSON line `sign-in-token` prints. */
export const signInTokenResultSchema = z.looseObject({
  command: z.literal('sign-in-token'),
  token: z.string().regex(/^[A-Za-z0-9_-]+$/u),
});

/** The one JSON line `create-admin` prints on stderr when it fails. Never contains the link. */
export const adminErrorSchema = z.looseObject({
  code: z.string().min(1),
  message: z.string(),
});

export const serverLogsOptionsSchema = z.object({
  tail: z.coerce.number().int().min(1).max(100000).default(200),
  follow: z.boolean().default(false),
});

export const serverResetOptionsSchema = z.object({
  source: z.string().min(1).optional(),
  yes: z.boolean().default(false),
});
