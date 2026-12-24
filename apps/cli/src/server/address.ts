import { apiOrigin } from '../api-client/client.ts';
import { CliError } from '../errors.ts';

/**
 * Where this machine reaches its own server: the published port on loopback.
 * Health checks, the saved key and the local CLI always use it.
 */
export const localOrigin = (port: number): string => `http://127.0.0.1:${String(port)}`;

/**
 * The address the server gives out for sign-in pages, invite links and device
 * login, or undefined for the local one. Only loopback may be plain http.
 */
export const publicOriginFor = (value: string, port: number): string | undefined => {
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
