import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { tryParseJson } from '@malm/contracts';
import { errorCode } from '@malm/os-compat';
import { CliError, cliErrors } from '../errors.ts';
import { loadSqlite } from '../server/state.ts';
import { accountRowSchema, authFileSchema, credentialRowSchema } from './login.schema.ts';

/**
 * A plan run needs this much sign-in lifetime left. The server sets the lifetime, a run
 * needs at least this long, and a longer run can outlive the token. OpenCode refreshes
 * a token only in its last 5 minutes, so a merely short one is never renewed on its own.
 */
export const opencodeGoLoginMinimumLifetimeMs = 30 * 60 * 1000;

const loginHint =
  'On OpenCode 2.x run opencode auth login opencode and choose "OpenCode account"; on 1.x run opencode auth login --provider opencode-go. Then run the same command again.';

const loginMissing = (message: string) =>
  new CliError({ code: 'OPENCODE_GO_PLAN_LOGIN_MISSING', message, hint: loginHint });

const dataDirectory = (): string =>
  join(process.env['XDG_DATA_HOME'] || join(homedir(), '.local', 'share'), 'opencode');

/** The database path, or undefined for `:memory:`, which OpenCode keeps nowhere on disk. */
const databasePath = (): string | undefined => {
  const configured = process.env['OPENCODE_DB'];
  return configured === ':memory:'
    ? undefined
    : resolve(dataDirectory(), configured || 'opencode.db');
};

/** A login found on this machine; `expiresAt` is a ms epoch, 0 or undefined when the issuer gave none. */
type Candidate = {
  token: string;
  oauth?: true;
  expiresAt?: number | null | undefined;
  server?: string | null | undefined;
  workspace?: string | null | undefined;
};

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

const rowsOrNone = <T>(query: () => T[]): T[] => {
  try {
    return query();
  } catch (error) {
    // Some OpenCode versions lack one of these tables.
    if (error instanceof Error && error.message.includes('no such table')) {
      return [];
    }
    throw error;
  }
};

type Database = InstanceType<Awaited<ReturnType<typeof loadSqlite>>['DatabaseSync']>;

/** The selected row of an integration, the one OpenCode itself would use; older rows never stand in for it. */
const credentialLogin = (database: Database, integration: string): Candidate[] =>
  rowsOrNone(() =>
    database
      .prepare(
        `SELECT json_extract(value, '$.type') AS type, json_extract(value, '$.key') AS key,
                json_extract(value, '$.access') AS access, json_extract(value, '$.expires') AS expires,
                json_extract(value, '$.metadata.server') AS server,
                json_extract(value, '$.metadata.orgID') AS workspace
         FROM credential WHERE integration_id = ?
         ORDER BY active DESC, time_created DESC, id DESC LIMIT 1`,
      )
      .all(integration),
  ).flatMap((raw) => {
    const row = credentialRowSchema.parse({ ...raw });
    if (row.type === 'key' && row.key) {
      // A key keeps its server and workspace, so a key for another server is refused like a sign-in.
      return [{ token: row.key, server: row.server, workspace: row.workspace }];
    }
    return row.type === 'oauth' && row.access
      ? [
          {
            token: row.access,
            oauth: true,
            expiresAt: row.expires,
            server: row.server,
            workspace: row.workspace,
          },
        ]
      : [];
  });

const accountRows = (database: Database, workspace: string) =>
  rowsOrNone(() =>
    database
      .prepare(
        `SELECT account.access_token, account.token_expiry, account.url, ${workspace} AS workspace FROM account
         JOIN account_state ON account_state.active_account_id = account.id`,
      )
      .all(),
  );

const accountLogin = (database: Database): Candidate[] => {
  let rows: Record<string, unknown>[];
  try {
    rows = accountRows(database, 'account_state.active_org_id');
  } catch (error) {
    // Some 1.x versions have no active_org_id column: that login has no workspace.
    if (!(error instanceof Error && error.message.includes('no such column'))) {
      throw error;
    }
    rows = accountRows(database, 'NULL');
  }
  return rows.flatMap((raw) => {
    const row = accountRowSchema.parse({ ...raw });
    return row.access_token
      ? [
          {
            token: row.access_token,
            expiresAt: row.token_expiry,
            server: row.url,
            workspace: row.workspace,
          },
        ]
      : [];
  });
};

const readDatabase = async (path: string): Promise<[Candidate[], Candidate[], Candidate[]]> => {
  try {
    await stat(path);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return [[], [], []];
    }
    throw error;
  }
  const { DatabaseSync } = await loadSqlite();
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    return [
      credentialLogin(database, 'opencode-go'),
      credentialLogin(database, 'opencode'),
      accountLogin(database),
    ];
  } finally {
    database.close();
  }
};

const readAuthFile = async (): Promise<Candidate[]> => {
  const path = join(dataDirectory(), 'auth.json');
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return [];
    }
    throw error;
  }
  const entry = authFileSchema.safeParse(tryParseJson(text)).data?.['opencode-go'];
  return entry?.type === 'api' && entry.key ? [{ token: entry.key }] : [];
};

/** Names the file that failed, so the error never blames the database for a bad auth.json. */
const readingFile = async <T>(path: string, read: () => Promise<T>): Promise<T> => {
  try {
    return await read();
  } catch (error) {
    throw cliErrors.planLoginUnreadable(path, errorCode(error));
  }
};

const hostOf = (server: string | null | undefined): string =>
  server && URL.canParse(server) ? new URL(server).host : 'an unreadable address';

/** One line of the staged file each: whitespace or a control character could forge another line. */
const singleLine = (value: string) => !/[\s\p{Cc}]/u.test(value);

const stagedLogin = (
  token: string,
  workspace: string | null | undefined,
  path: string | undefined,
) => {
  if (!singleLine(token) || (workspace && !singleLine(workspace))) {
    throw cliErrors.planLoginUnreadable(path ?? dataDirectory(), 'invalid_login');
  }
  return workspace ? `${token}\n${workspace}` : token;
};

const decide = (login: Candidate | undefined, now: number, path: string | undefined): string => {
  if (!login) {
    throw loginMissing(`No OpenCode Go login was found in ${path ?? dataDirectory()}.`);
  }
  const { token, expiresAt, server, workspace } = login;
  if (!trustedServer(server)) {
    throw loginMissing(
      `The OpenCode login on this machine is for another server (${hostOf(server)}), not opencode.ai, so it is not used.`,
    );
  }
  if (expiresAt && expiresAt - now < opencodeGoLoginMinimumLifetimeMs) {
    throw new CliError({
      code: 'OPENCODE_GO_PLAN_LOGIN_STALE',
      message:
        'The OpenCode sign-in on this machine expires within 30 minutes, too soon for a plan run.',
      hint: loginHint,
      details: { expires_at: new Date(expiresAt).toISOString() },
    });
  }
  return stagedLogin(token, workspace, path);
};

/**
 * The staged file for the host's OpenCode Go login: line 1 is the credential, an API key
 * as is or the access token of a sign-in with at least 30 minutes left; line 2, when the
 * login names a workspace, is its id (OpenCode sends it as x-opencode-org-id). The first login found decides: a
 * stale or foreign one is refused, never skipped for an older one that could bill
 * another account. Only the access token is read; the refresh token is never selected,
 * so a trial can never refresh or rotate the host login. The CLI never refreshes it:
 * only signing in again renews a short sign-in.
 */
export const readOpencodeGoLogin = async (now = Date.now()): Promise<string> => {
  const path = databasePath();
  const [go, opencode, accounts] = path
    ? await readingFile(path, () => readDatabase(path))
    : ([[], [], []] as const);
  const authFile = await readingFile(join(dataDirectory(), 'auth.json'), readAuthFile);
  const signIn = opencode.filter((login) => login.oauth);
  const keys = opencode.filter((login) => !login.oauth);
  return decide([...signIn, ...go, ...authFile, ...keys, ...accounts][0], now, path);
};
