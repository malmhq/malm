import { apiKey } from '@better-auth/api-key';
import type { BetterAuthPlugin } from 'better-auth';

/**
 * Organization API keys with the `malm_` prefix readers use to route a bearer value;
 * `index.ts` verifies them with its own read-only lookup, not `verifyApiKey`.
 */
const apiKeyFields = {
  configId: 'config_id',
  referenceId: 'reference_id',
  refillInterval: 'refill_interval',
  refillAmount: 'refill_amount',
  lastRefillAt: 'last_refill_at',
  rateLimitEnabled: 'rate_limit_enabled',
  rateLimitTimeWindow: 'rate_limit_time_window',
  rateLimitMax: 'rate_limit_max',
  requestCount: 'request_count',
  lastRequest: 'last_request',
  expiresAt: 'expires_at',
  createdAt: 'created_at',
  updatedAt: 'updated_at',
} as const;

/** Every key lives 90 days; a customer creates a replacement before that. */
export const ORGANIZATION_API_KEY_LIFETIME_SECONDS = 90 * 24 * 60 * 60;

/**
 * The plugin's endpoint types stay out of the instance type, since they push the
 * `createBuiltInAuth` return type past TypeScript's serialization limit.
 */
export const organizationApiKeys = (): BetterAuthPlugin =>
  apiKey({
    references: 'organization',
    defaultPrefix: 'malm_',
    // A fixed lifetime keeps the promise in the docs: a client-supplied
    // `expiresIn` is refused rather than silently shortened or extended.
    keyExpiration: {
      defaultExpiresIn: ORGANIZATION_API_KEY_LIFETIME_SECONDS,
      disableCustomExpiresTime: true,
    },
    // The product API does not rate-limit by key.
    rateLimit: { enabled: false },
    schema: { apikey: { fields: apiKeyFields } },
  });
