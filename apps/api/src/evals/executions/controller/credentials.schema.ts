import { z } from 'zod';
import {
  controllerScopeSchema,
  controllerActionClaimSchema,
  kubernetesEnvironmentSchema,
  sha256Schema,
} from '@malm/eval-contracts';
import { malmStoreReferenceSchema } from '../../../secrets/policy.schema.ts';

/** One pinned trial credential a launch resolved and the intent recorded. */
export const controllerCredentialPolicySchema = z
  .object({
    reference: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/u),
    revision: z.number().int().positive(),
    purpose: z.literal('product-test'),
    destination: z
      .url()
      .refine((value) => new URL(value).protocol === 'https:' && value === new URL(value).origin),
  })
  .strict();

export const controllerTargetCredentialsSchema = z
  .object({
    scope: z.union([controllerScopeSchema, controllerActionClaimSchema]),
    config_sha256: sha256Schema,
    environment: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/u), z.string().max(65536)),
    candidate_env: z.array(z.string()).max(64),
    secrets: z.array(z.string().max(65536)).max(64),
    policy: z
      .array(
        controllerCredentialPolicySchema.extend({
          vault: malmStoreReferenceSchema.optional(),
        }),
      )
      .max(64),
    egress: kubernetesEnvironmentSchema.shape.egress.unwrap(),
  })
  .strict()
  .refine(
    (value) => Buffer.byteLength(JSON.stringify(value)) <= 512 * 1024,
    'Target credentials exceed their private runtime allowance.',
  );

/**
 * The per-attempt model value, kept so its evidence can still be redacted after a
 * restart. Older gateway attempts also wrote `scope`, `base_url` and `ca_sha256`;
 * those fields are ignored rather than refused during an upgrade.
 */
export const controllerModelNonceFactSchema = z
  .object({
    nonce: z.string().min(1).max(65536),
  })
  .loose();
