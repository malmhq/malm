import { Pool } from 'pg';
import type { PoolClient, PoolConfig } from 'pg';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

export type Database = NodePgDatabase & { $client: Pool };
export type Transaction = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0];
export type DatabaseSession = NodePgDatabase;

/** Optional connection-session overrides; callers that need long-running work (migrations) disable timeouts with `0`. */
export type DatabaseOptions = {
  /** Most connections the pool opens; `undefined` keeps the default of 8. */
  poolSize?: number;
  /** Names the pool in the log event that reports it ran out of connections. */
  service?: string;
  /**
   * Server-side statement timeout in milliseconds. `undefined` keeps the `5000` default;
   * `0` is falsy, so node-postgres omits `statement_timeout` from the startup packet and
   * independent server or URL settings stay in effect.
   */
  statementTimeout?: number;
  /**
   * Client-side query read timeout in milliseconds. `undefined` keeps the `7000` default;
   * `0` is falsy, so node-postgres arms no client read timer (no timeout).
   */
  queryTimeout?: number;
};

const poolExhaustedLogIntervalMs = 5000;

/** node-postgres fails a queued checkout with this message when every connection is busy or still connecting. */
const poolFullMessage = 'timeout exceeded when trying to connect';

type ConnectCallback = Parameters<Pool['connect']>[0];

/** A pool that logs one event per interval when a caller waits too long for a free connection; the caller still gets the error. */
class ReportingPool extends Pool {
  private lastReportedAt = Number.NEGATIVE_INFINITY;
  private readonly service: string | undefined;

  constructor(options: PoolConfig, service: string | undefined) {
    super(options);
    this.service = service;
  }

  private report(error: unknown) {
    const now = Date.now();
    if (
      !(error instanceof Error) ||
      error.message !== poolFullMessage ||
      now - this.lastReportedAt < poolExhaustedLogIntervalMs
    ) {
      return;
    }
    this.lastReportedAt = now;
    console.error(
      JSON.stringify({
        event: 'database_pool_exhausted',
        ...(this.service ? { service: this.service } : {}),
        total: this.totalCount,
        idle: this.idleCount,
        waiting: this.waitingCount,
      }),
    );
  }

  // pool.query checks out through `this.connect`, so this covers every caller.
  override connect(): Promise<PoolClient>;
  override connect(callback: ConnectCallback): void;
  override connect(callback?: ConnectCallback): Promise<PoolClient> | void {
    if (callback) {
      super.connect((error, client, done) => {
        this.report(error);
        callback(error, client, done);
      });
      return;
    }
    return super.connect().catch((error: unknown) => {
      this.report(error);
      throw error;
    });
  }
}

/** Each service supplies its own restricted role; shared setup does not share credentials. */
export const openDatabase = (connectionString: string, options: DatabaseOptions = {}): Database => {
  const pool = new ReportingPool(
    {
      connectionString,
      max: options.poolSize ?? 8,
      // Reads started together on one connection share a round trip instead of waiting in turn.
      pipeline: true,
      connectionTimeoutMillis: 3000,
      idleTimeoutMillis: 30000,
      statement_timeout: options.statementTimeout ?? 5000,
      query_timeout: options.queryTimeout ?? 7000,
    },
    options.service,
  );
  pool.on('error', () => {
    console.error(JSON.stringify({ event: 'database_idle_connection_lost' }));
  });
  const db = drizzle(pool);
  // Pinned Drizzle acquires before BEGIN's try/finally; pin here so a failed BEGIN cannot leak a connection.
  db.transaction = (work, config) =>
    withDatabaseSession(db, (session) => session.transaction(work, config));
  return db;
};

/** Pin session locks and transactions to one connection; discard it on any failed lifecycle. */
export const withDatabaseSession = async <T>(
  db: Database,
  work: (session: DatabaseSession) => Promise<T>,
  onFailure?: (error: Error) => void,
): Promise<T> => {
  const connection = await db.$client.connect();
  let discard = true;
  let failure: Error | undefined;
  // Checked-out clients emit errors themselves; the pool owns only idle-client errors.
  const failed = (error: Error) => {
    failure ??= error;
    onFailure?.(error);
  };
  connection.on('error', failed);
  try {
    const value = await work(drizzle(connection));
    if (failure) {
      throw failure;
    }
    discard = false;
    return value;
  } finally {
    connection.release(discard);
    connection.removeListener('error', failed);
  }
};

/** The pool is not connected as its service's dedicated restricted role. */
export class RestrictedRoleError extends Error {
  constructor(role: string) {
    super(`This service requires its restricted database role (${role}).`);
    this.name = 'RestrictedRoleError';
  }
}

/** The pool must connect as exactly `role`, with no superuser, bypass, create or inherited privileges. */
export const assertRestrictedRole = async (pool: Database, role: string) => {
  const result = await pool.execute(
    sql`SELECT current_user = ${role}::text AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member = pg_roles.oid) AS safe FROM pg_roles WHERE rolname = current_user`,
  );
  if (result.rows[0]?.['safe'] !== true) {
    throw new RestrictedRoleError(role);
  }
};
