import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tryParseJson } from '@malm/contracts';
import { errorCode } from '@malm/os-compat';
import { CliError } from '../errors.ts';
import { loadSqlite } from '../server/state.ts';
import { authFileSchema, credentialRowSchema, type SavedLogin } from './login.schema.ts';

/** Where OpenCode keeps its data when XDG_DATA_HOME points into `folder`. */
export const opencodeDataDirectory = (folder: string): string => join(folder, 'data', 'opencode');
export const opencodeDatabasePath = (folder: string): string =>
  join(opencodeDataDirectory(folder), 'opencode.db');

const signInFailed = (message: string) =>
  new CliError({
    code: 'OPENCODE_SIGN_IN_FAILED',
    message,
    hint: 'Run malm ai-providers add opencode-go-plan again and finish the sign-in in your browser (OpenCode 1.x: paste a Go API key).',
  });

const opencodeServers = new Set(['opencode.ai', 'console.opencode.ai']);

/** Only opencode.ai itself may receive the credential. */
const trustedServer = (server: string | null | undefined): boolean => {
  if (!server) {
    return true;
  }
  try {
    const url = new URL(server);
    return url.protocol === 'https:' && opencodeServers.has(url.hostname);
  } catch {
    return false;
  }
};

/** One line of the staged file each: whitespace or a control character could forge another line. */
export const singleLine = (value: string) => !/[\s\p{Cc}]/u.test(value);

const exists = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    (error: unknown) => {
      if (errorCode(error) === 'ENOENT') {
        return false;
      }
      throw error;
    },
  );

const signInFromRow = (raw: Record<string, unknown>): SavedLogin => {
  const parsed = credentialRowSchema.safeParse({ ...raw });
  if (!parsed.success) {
    throw signInFailed('The OpenCode sign-in did not leave a usable login.');
  }
  const row = parsed.data;
  if (row.type !== 'oauth' || !row.access || !row.refresh || typeof row.expires !== 'number') {
    throw signInFailed('The OpenCode sign-in did not leave a usable login.');
  }
  if (!trustedServer(row.server)) {
    throw signInFailed(
      'The OpenCode sign-in is for a server other than opencode.ai, so it is not saved.',
    );
  }
  return {
    kind: 'sign-in',
    access: row.access,
    refresh: row.refresh,
    expires_at: row.expires,
    workspace: row.workspace || null,
  };
};

const readSignIn = async (folder: string): Promise<SavedLogin | undefined> => {
  const path = opencodeDatabasePath(folder);
  if (!(await exists(path))) {
    return undefined;
  }
  const { DatabaseSync } = await loadSqlite();
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    const raw = database
      .prepare(
        `SELECT json_extract(value, '$.type') AS type, json_extract(value, '$.access') AS access,
                json_extract(value, '$.refresh') AS refresh, json_extract(value, '$.expires') AS expires,
                json_extract(value, '$.metadata.server') AS server,
                json_extract(value, '$.metadata.orgID') AS workspace
         FROM credential WHERE integration_id = 'opencode'
         ORDER BY active DESC, time_created DESC, id DESC LIMIT 1`,
      )
      .get();
    return raw && signInFromRow(raw);
  } catch (error) {
    // A fresh 2.x database always has the table; a 1.x folder has no database at all.
    if (error instanceof Error && error.message.includes('no such table')) {
      return undefined;
    }
    throw error;
  } finally {
    database.close();
  }
};

const readKey = async (folder: string): Promise<SavedLogin | undefined> => {
  let text: string;
  try {
    text = await readFile(join(opencodeDataDirectory(folder), 'auth.json'), 'utf8');
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
  const entry = authFileSchema.safeParse(tryParseJson(text)).data?.['opencode-go'];
  return entry?.type === 'api' && entry.key ? { kind: 'key', key: entry.key } : undefined;
};

/** The login a sign-in just wrote into `folder`; a login that could forge a staged line is refused. */
export const readOpencodeLoginFolder = async (folder: string): Promise<SavedLogin> => {
  const login = (await readSignIn(folder)) ?? (await readKey(folder));
  if (!login) {
    throw signInFailed('The OpenCode sign-in finished without leaving a login.');
  }
  const values =
    login.kind === 'key' ? [login.key] : [login.access, login.refresh, login.workspace ?? ''];
  if (!values.every(singleLine)) {
    throw signInFailed('The OpenCode sign-in left a login in an unexpected form.');
  }
  return login;
};
