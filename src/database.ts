import { defaultEnv, value, type Env } from './env.js';

export type BerthDatabase =
  | { kind: 'libsql'; url: string; authToken?: string }
  | { kind: 'sqlite'; path: string };

export interface ResolveDatabaseOptions {
  env?: Env;
  /** Local SQLite file when no libSQL URL is set. Default: `BERTH_SQLITE_PATH`, then `./berth.sqlite`. */
  path?: string;
}

/**
 * Picks the database Berth bound to this environment: a linked or configured libSQL server
 * (`LIBSQL_URL` / `LIBSQL_AUTH_TOKEN`), otherwise the Worker's local SQLite file.
 * The URL is used as given: Berth injects `http://` for its sqld, while hosted libSQL
 * (`libsql://…turso.io`) needs the TLS that `libsql://` implies.
 */
export function resolveBerthDatabase(options: ResolveDatabaseOptions = {}): BerthDatabase {
  const env = options.env ?? defaultEnv();
  const url = value(env, 'LIBSQL_URL');
  if (url) {
    const authToken = value(env, 'LIBSQL_AUTH_TOKEN');
    return authToken ? { kind: 'libsql', url, authToken } : { kind: 'libsql', url };
  }
  if (value(env, 'BERTH_WORKER_DATABASE') === 'libsql') {
    throw new Error('better-auth-berth: this Worker uses libSQL but LIBSQL_URL is not set; link a libSQL database or set the variable');
  }
  return { kind: 'sqlite', path: options.path ?? value(env, 'BERTH_SQLITE_PATH') ?? './berth.sqlite' };
}

/** libSQL client config for either kind; a local file becomes a `file:` URL. */
export function libsqlConfig(db: BerthDatabase): { url: string; authToken?: string } {
  if (db.kind === 'libsql') return db.authToken ? { url: db.url, authToken: db.authToken } : { url: db.url };
  return { url: db.path === ':memory:' ? ':memory:' : `file:${db.path}` };
}
