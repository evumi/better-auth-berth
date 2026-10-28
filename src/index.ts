import type { BetterAuthOptions } from 'better-auth';
import { defaultEnv, value, type Env } from './env.js';
import { berthKVStorage, type KVStorageOptions } from './storage.js';

export type { Env } from './env.js';
export { resolveBerthDatabase, libsqlConfig, type BerthDatabase, type ResolveDatabaseOptions } from './database.js';
export { berthKVStorage, createRedisStorage, type BerthKVStorage, type KVStorageOptions, type RedisCommander } from './storage.js';
export { toWorkerHandler, betterAuthInterceptor, type WorkerContext, type WorkerNext, type AuthHandler, type InterceptorOptions } from './handler.js';

/** `BETTER_AUTH_URL`, otherwise the environment's public address Berth injects as `BERTH_PUBLIC_URL`. */
export function berthBaseURL(env: Env = defaultEnv()): string | undefined {
  const url = value(env, 'BETTER_AUTH_URL') ?? value(env, 'BERTH_PUBLIC_URL');
  return url?.replace(/\/+$/, '');
}

export interface WithBerthOptions {
  env?: Env;
  /** `false` keeps all auth data in the database even when the `kv` capability is on. */
  kv?: false | Omit<KVStorageOptions, 'env'>;
  /**
   * Addresses or CIDRs of the reverse proxies in front of the app. better-auth then walks
   * `x-forwarded-for` right to left past them; without it only a single-value header is trusted.
   */
  trustedProxies?: string[];
}

/**
 * Fills the Berth-specific parts of a better-auth config. Values already in `options` win;
 * `session`, `rateLimit` and `advanced` are merged one level deep.
 *
 * - `baseURL` and `trustedOrigins` from {@link berthBaseURL}.
 * - `secondaryStorage` on Berth KV with rate limits there. Sessions stay in the database as
 *   well (`storeSessionInDatabase`): project KV is small and `noeviction`, so a full KV must not
 *   lock everyone out, and sessions should survive a KV reset.
 */
export type BerthFields = Pick<BetterAuthOptions, 'baseURL' | 'trustedOrigins' | 'secondaryStorage' | 'session' | 'rateLimit' | 'advanced'>;

export function withBerth<O extends BetterAuthOptions>(options: O, berth: WithBerthOptions = {}): O & BerthFields {
  const env = berth.env ?? defaultEnv();
  const baseURL = options.baseURL ?? berthBaseURL(env);
  const storage = options.secondaryStorage ?? (berth.kv === false ? undefined : berthKVStorage({ ...berth.kv, env }));
  const out: BetterAuthOptions = { ...options };
  if (baseURL !== undefined) out.baseURL = baseURL;
  if (options.trustedOrigins === undefined && typeof baseURL === 'string') out.trustedOrigins = [new URL(baseURL).origin];
  if (storage) {
    out.secondaryStorage = storage;
    out.session = { storeSessionInDatabase: true, ...options.session };
  }
  out.rateLimit = { storage: storage ? 'secondary-storage' : 'database', ...options.rateLimit };
  if (berth.trustedProxies?.length) {
    out.advanced = {
      ...options.advanced,
      ipAddress: { trustedProxies: berth.trustedProxies, ...options.advanced?.ipAddress },
    };
  }
  return out as O & BerthFields;
}
