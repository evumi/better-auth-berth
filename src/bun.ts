import { Database } from 'bun:sqlite';
import { resolveBerthDatabase, type ResolveDatabaseOptions } from './database.js';

/**
 * The Worker's local SQLite (`BERTH_SQLITE_PATH`, on the environment's volume) as a
 * `bun:sqlite` Database, which better-auth accepts directly as `database`.
 * Same durability as the Worker template: WAL, synchronous=FULL, 5 s busy timeout.
 */
export function openBerthSqlite(options: ResolveDatabaseOptions = {}): Database {
  const db = resolveBerthDatabase(options);
  if (db.kind !== 'sqlite') {
    throw new Error('better-auth-berth: LIBSQL_URL is set; use @evumi/better-auth-berth/libsql for a libSQL database');
  }
  const sqlite = new Database(db.path, { create: true, strict: true });
  sqlite.run('PRAGMA busy_timeout = 5000');
  if (db.path !== ':memory:') sqlite.run('PRAGMA journal_mode = WAL');
  sqlite.run('PRAGMA synchronous = FULL');
  sqlite.run('PRAGMA foreign_keys = ON');
  return sqlite;
}
