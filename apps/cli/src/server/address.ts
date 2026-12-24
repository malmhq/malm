import { apiOrigin } from '../api-client/client.ts';
import { CliError } from '../errors.ts';
import { publishAddressSchema } from './server.schema.ts';

/**
 * Where this machine reaches its own server: the published port on loopback.
 * Health checks, the saved key and the local CLI always use it.
 */
export const localOrigin = (port: number): string => `http://127.0.0.1:${String(port)}`;

/**
 * The address the server gives out for sign-in pages, invite links and device
 * login, or undefined for the local one. Only loopback may be plain http.
 */
const publicOriginFor = (value: string, port: number): string | undefined => {
  let origin: string;
  try {
    origin = apiOrigin(value, true);
  } catch {
    throw new CliError({
      code: 'ORIGIN_INVALID',
      message: `${value} cannot be the server's public address: it must be https, without a path or credentials. Plain http would send passwords, sign-in cookies and API keys unencrypted, so it is accepted only on localhost, 127.0.0.1 or [::1].`,
      hint: 'Put an HTTPS proxy in front of the server and pass its address, for example malm server up --public-origin https://malm.example.com.',
      exitCode: 2,
    });
  }
  return origin === localOrigin(port) ? undefined : origin;
};

/**
 * The extra IPv4 interface the API port is published on, or undefined for
 * loopback alone, which is always published.
 */
const publishAddressFor = (value: string): string | undefined => {
  const address = publishAddressSchema.safeParse(value);
  if (!address.success) {
    throw new CliError({
      code: 'PUBLISH_ADDRESS_INVALID',
      message: `${value} is not an IPv4 address of this machine.`,
      hint: 'Pass the address of one network interface, 0.0.0.0 for all of them, or 127.0.0.1 for loopback only.',
      exitCode: 2,
    });
  }
  return address.data === '127.0.0.1' ? undefined : address.data;
};

/** What the operator accepts by publishing beyond loopback; said on every `up`. */
export const publishedWarning = (address: string): string =>
  `The API port is also published on ${address} without TLS. Anything that can reach it there can read and send traffic unencrypted, and Docker opens the port past some host firewalls (ufw on Linux). Keep that network private, and give people the HTTPS address with --public-origin.`;

type AddressRecord = {
  public_origin?: string | undefined;
  publish_address?: string | undefined;
};

/** What this run asks for, else what the server recorded, checked either way. */
export const chosenAddresses = (
  requested: { publicOrigin?: string | undefined; publishAddress?: string | undefined },
  recorded: AddressRecord | undefined,
  port: number,
) => {
  const origin = requested.publicOrigin ?? recorded?.public_origin;
  const address = requested.publishAddress ?? recorded?.publish_address;
  return {
    publicOrigin: origin === undefined ? undefined : publicOriginFor(origin, port),
    publishAddress: address === undefined ? undefined : publishAddressFor(address),
  };
};

/** The recorded choices as `up` options, for `reset` to carry over. */
export const recordedAddressOptions = (recorded: AddressRecord | undefined) => ({
  ...(recorded?.public_origin === undefined ? {} : { publicOrigin: recorded.public_origin }),
  ...(recorded?.publish_address === undefined ? {} : { publishAddress: recorded.publish_address }),
});
