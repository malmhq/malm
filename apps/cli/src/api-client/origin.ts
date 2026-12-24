import { parseJson } from '@malm/contracts';
import { CliError } from '../errors.ts';
import { readServerState, serverStateChangedAt } from '../server/state.ts';
import { apiOrigin } from './client.ts';
import { defaultProfile, rememberedServerSchema } from './account.schema.ts';

/** No origin was named and no local server is recorded: Malm never guesses a hosted API. */
export const originRequired = () =>
  new CliError({
    code: 'ORIGIN_REQUIRED',
    message: 'No API origin was chosen and no local server is recorded.',
    hint: 'Run malm server up to start a local server, or run malm login --api-origin <origin> to sign in to another server.',
    exitCode: 2,
  });

/**
 * localhost, 127.0.0.1 and [::1] with the same scheme and port name one server.
 * Only a match against the record may rewrite an origin: resolveOriginSource then
 * returns the recorded spelling, so the local key is sent where `server up` published.
 */
const sameOrigin = (a: string, b: string) => {
  const canonical = (origin: string) => {
    const url = new URL(origin);
    if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      url.hostname = '127.0.0.1';
    }
    return url.origin;
  };
  return canonical(a) === canonical(b);
};

const parsedLoopback = (value: string) => {
  try {
    return apiOrigin(value, true);
  } catch {
    return undefined;
  }
};

export type OriginSelection = {
  apiOrigin?: string | undefined;
  profile?: string | undefined;
  allowLoopbackHttp: boolean;
};

/** The local server this machine recorded. An unreadable record is an error, never "none". */
const recordedLocalServer = async () => {
  try {
    return await readServerState();
  } catch (error) {
    if (error instanceof CliError && error.code === 'SERVER_STATE_INVALID') {
      // malm server down cannot remove an unreadable record, so the hint points at the file instead.
      throw new CliError(
        {
          code: error.code,
          message: error.message,
          hint: `${error.hint} Or pass --api-origin to use another server.`,
          details: error.details,
          exitCode: error.exitCode,
          retryable: error.retryable,
        },
        'external',
      );
    }
    throw error;
  }
};

/**
 * The origin the recorded local server published, whatever profile a command
 * selects. The record is the only source that implies loopback HTTP, because
 * `server up` publishes the API on 127.0.0.1.
 */
const localServerOrigin = async (): Promise<string | undefined> => {
  const state = await recordedLocalServer();
  if (state === undefined) {
    return undefined;
  }
  try {
    return apiOrigin(state.origin, true);
  } catch {
    return undefined;
  }
};

/** The same origin, but only once `up` finished; plan authentication needs a running server. */
export const readyLocalServerOrigin = async (): Promise<string | undefined> => {
  const state = await readableLocalServer();
  if (state?.status !== 'ready') {
    return undefined;
  }
  try {
    return apiOrigin(state.origin, true);
  } catch {
    return undefined;
  }
};

/**
 * The credential profile the local server keeps its sign-in in, when `origin` is
 * that server. A plain `malm login` and `--profile local` then share one entry.
 */
export const localServerProfile = async (origin: string): Promise<string | undefined> => {
  const state = await readableLocalServer();
  if (state === undefined) {
    return undefined;
  }
  try {
    return apiOrigin(state.origin, true) === origin ? state.profile : undefined;
  } catch {
    return undefined;
  }
};

/** For callers that already hold an explicit origin: a broken record just means no local match. */
const readableLocalServer = async () => {
  try {
    return await recordedLocalServer();
  } catch (error) {
    if (error instanceof CliError && error.code === 'SERVER_STATE_INVALID') {
      return undefined;
    }
    throw error;
  }
};

/** The recorded origin for callers holding an explicit origin: a broken record just means no match. */
const readableLocalOrigin = async (): Promise<string | undefined> => {
  const state = await readableLocalServer();
  return state === undefined ? undefined : parsedLoopback(state.origin);
};

/**
 * The recorded local server's origin when Malm may use it without being told:
 * undefined with no record, an error when the record is not ready or unreadable.
 */
export const chosenLocalServerOrigin = async (): Promise<string | undefined> => {
  const state = await recordedLocalServer();
  if (state !== undefined && state.status !== 'ready') {
    throw new CliError({
      code: 'SERVER_NOT_READY',
      message: 'The local server record is not ready, so Malm did not choose a server.',
      hint: 'Run malm server up to finish starting it, malm server down to remove it, or pass --api-origin to use another server.',
    });
  }
  return localServerOrigin();
};

const rememberedServerEntry = (profile: string) => `server:${profile}`;

/** Remember the server a successful login chose, in the same credential store as the sign-in. */
export const rememberServer = async (profile: string, origin: string): Promise<void> => {
  const { writeCredentialProfile } = await import('../credentials/credentials.ts');
  await writeCredentialProfile(
    rememberedServerEntry(profile),
    JSON.stringify({ origin, chosen_at: new Date().toISOString() }),
  );
};

/** Forget the remembered server, but only when it is `origin`: another login's choice stays. */
export const forgetServer = async (profile: string, origin?: string): Promise<void> => {
  const remembered = await readRememberedServer(profile);
  if (remembered !== undefined && (origin === undefined || remembered.origin === origin)) {
    const { removeCredentialProfile } = await import('../credentials/credentials.ts');
    await removeCredentialProfile(rememberedServerEntry(profile));
  }
};

/** The server of the last successful login for this profile; an unreadable entry is no choice. */
const readRememberedServer = async (profile: string) => {
  const { readCredentialProfile } = await import('../credentials/credentials.ts');
  const stored = await readCredentialProfile(rememberedServerEntry(profile));
  if (stored.status !== 'available' || typeof stored.value !== 'string') {
    return undefined;
  }
  try {
    const remembered = rememberedServerSchema.parse(parseJson(stored.value));
    return {
      origin: apiOrigin(remembered.origin, true),
      chosenAt: Date.parse(remembered.chosen_at),
    };
  } catch {
    return undefined;
  }
};

/**
 * The last login's server, only for a MALM_HOME that signed in: the credential store is
 * shared by every home, so a fresh home must not reach the server of another one's login.
 */
const readHomeServer = async (profile: string) => {
  const { profileNames } = await import('../credentials/profile-index.ts');
  return (await profileNames()).includes(rememberedServerEntry(profile))
    ? readRememberedServer(profile)
    : undefined;
};

/**
 * The server Malm may use without being told: the last login's, unless the local
 * server was recorded after it; otherwise the recorded local server.
 * A local record that is not ready is an error, never a reason to pick another server.
 */
export const impliedServerOrigin = async (
  profile = defaultProfile,
): Promise<{ origin: string; implied: 'login' | 'local' } | undefined> => {
  const remembered = await readHomeServer(profile);
  if (remembered !== undefined) {
    const recordedAt = await serverStateChangedAt();
    if (recordedAt === undefined || remembered.chosenAt > recordedAt) {
      return { origin: remembered.origin, implied: 'login' };
    }
  }
  const local = await chosenLocalServerOrigin();
  return local === undefined ? undefined : { origin: local, implied: 'local' };
};

/**
 * The one place that chooses an API origin: `--api-origin`, then `MALM_API_ORIGIN`,
 * then whichever of the last login's server and the recorded local server was
 * chosen most recently; with none of them it fails.
 * `--profile` names a saved credential and the login whose server it remembers.
 * `implied` says which record chose the origin when no flag or variable did.
 */
export const resolveOriginSource = async (
  selection: OriginSelection,
): Promise<{ origin: string; implied?: 'login' | 'local' }> => {
  const requested = selection.apiOrigin ?? process.env['MALM_API_ORIGIN'];
  if (requested !== undefined) {
    // The recorded local server's own origin, in any loopback spelling, resolves to the record's spelling.
    const recorded = await readableLocalOrigin();
    const named = parsedLoopback(requested);
    if (recorded !== undefined && named !== undefined && sameOrigin(named, recorded)) {
      return { origin: recorded };
    }
    // Setting MALM_API_ORIGIN is an explicit choice, so it may name a literal loopback http origin.
    const fromEnvironment = selection.apiOrigin === undefined;
    return {
      origin: apiOrigin(requested, selection.allowLoopbackHttp || fromEnvironment),
    };
  }
  const implied = await impliedServerOrigin(selection.profile);
  if (implied !== undefined) {
    return implied;
  }
  throw originRequired();
};

export const resolveApiOrigin = async (selection: OriginSelection): Promise<string> =>
  (await resolveOriginSource(selection)).origin;
