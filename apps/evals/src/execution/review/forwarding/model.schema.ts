import { isIPv4 } from 'node:net';
import { z } from 'zod';
import { trialModelCredentialSchema } from '../../assigned/assignment.schema.ts';

const isPrivateIpv4 = (host: string) => {
  const [first, second = 0] = host.split('.').map(Number);
  return (
    first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  );
};

export const forwardedReviewModelSchema = z
  .object({
    base_url: trialModelCredentialSchema.shape.base_url.refine((value) => {
      const url = new URL(value);
      return (
        ['http:', 'https:'].includes(url.protocol) &&
        value === url.origin &&
        Number(url.port) >= 1024 &&
        isIPv4(url.hostname) &&
        isPrivateIpv4(url.hostname)
      );
    }, 'A reviewer forwarder must use its private host gateway origin.'),
  })
  .strict();
export const forwardedReviewNonceSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);
// A provider review binds its provider's origin; a local forwarder is checked again at use.
export const reviewModelBindingsSchema = z.array(trialModelCredentialSchema).min(1).max(64);
