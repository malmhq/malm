import {
  ApiError,
  secretHttpsUrlMessage,
  secretHttpsUrlSchema,
  secretOriginMessage,
  secretNewOriginSchema,
} from '@malm/contracts';
import { typedAddressesSchema } from './secrets.schema.ts';

/** Runs before body validation, whose generic message would not say what to type. */
export const requireAddresses = (body: unknown) => {
  const typed = typedAddressesSchema.safeParse(body).data;
  if (!typed) {
    return;
  }
  if (!typed.destinations.every((address) => secretNewOriginSchema.safeParse(address).success)) {
    throw new ApiError({
      status: 400,
      code: 'SECRET_DESTINATION_INVALID',
      message: secretOriginMessage,
      hint: 'Nothing was saved. Send each destination exactly as an HTTPS origin.',
    });
  }
  const urls = [typed.auth.issuer, typed.auth.resource].filter((url) => url !== undefined);
  if (!urls.every((url) => secretHttpsUrlSchema.safeParse(url).success)) {
    throw new ApiError({
      status: 400,
      code: 'INVALID_REQUEST',
      message: secretHttpsUrlMessage,
      hint: 'Nothing was saved. Send the OAuth issuer and resource as HTTPS URLs.',
    });
  }
};
