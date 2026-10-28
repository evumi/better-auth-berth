import type { Client } from '@libsql/client';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import type { ResolveDatabaseOptions } from './database.js';
import { createBerthLibsqlClient } from './libsql.js';

export interface BerthDrizzleOptions<S extends Record<string, unknown>> extends ResolveDatabaseOptions {
  schema?: S;
  /** Reuse a client, e.g. one shared with other code. */
  client?: Client;
}

/**
 * Drizzle over libSQL for the environment's database. Pass it to
 * `drizzleAdapter(db, { provider: 'sqlite' })`; app tables and auth tables share one client.
 */
export function createBerthDrizzle<S extends Record<string, unknown> = Record<string, never>>(
  options: BerthDrizzleOptions<S> = {},
): LibSQLDatabase<S> & { $client: Client } {
  const client = options.client ?? createBerthLibsqlClient(options);
  return drizzle(client, options.schema ? { schema: options.schema } : {}) as LibSQLDatabase<S> & { $client: Client };
}
