import { createClient, type Client } from '@libsql/client';
import { LibsqlDialect } from '@libsql/kysely-libsql';
import { libsqlConfig, resolveBerthDatabase, type ResolveDatabaseOptions } from './database.js';

/** A `@libsql/client` for the environment's database (remote libSQL or the local file). */
export function createBerthLibsqlClient(options: ResolveDatabaseOptions = {}): Client {
  return createClient(libsqlConfig(resolveBerthDatabase(options)));
}

/**
 * better-auth `database` option through its built-in Kysely adapter, so
 * `npx @better-auth/cli migrate` and `getMigrations()` work against the same database.
 */
export function berthLibsqlDatabase(options: ResolveDatabaseOptions = {}) {
  return { dialect: new LibsqlDialect(libsqlConfig(resolveBerthDatabase(options))), type: 'sqlite' as const };
}
