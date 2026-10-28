import type { SecondaryStorage } from 'better-auth';
import { defaultEnv, value, type Env } from './env.js';

/** The one method this module needs; Bun's `RedisClient` has it, other clients can be wrapped. */
export interface RedisCommander {
  send(command: string, args: string[]): Promise<unknown>;
  close?(): void;
}

export interface BerthKVStorage extends SecondaryStorage {
  /** Closes the connection this storage opened. Call it from the Worker's `onStop`. */
  close(): void;
}

export interface KVStorageOptions {
  env?: Env;
  /** Defaults to `BERTH_KV_URL`. */
  url?: string;
  /** Defaults to `BERTH_KV_PREFIX`. Berth's ACL only allows keys under it. */
  prefix?: string;
  /** Prepended after `prefix`, so auth data stays apart from the app's own keys. Default `auth:`. */
  namespace?: string;
  /** Use an existing client instead of opening one with Bun's `RedisClient`. */
  client?: RedisCommander;
}

/**
 * better-auth secondary storage on the project's Berth KV (Valkey).
 * Returns `undefined` when the `kv` capability is off (no `BERTH_KV_URL`), so callers can
 * pass the result straight through and better-auth keeps everything in the database.
 */
export function berthKVStorage(options: KVStorageOptions = {}): BerthKVStorage | undefined {
  const env = options.env ?? defaultEnv();
  const url = options.url ?? value(env, 'BERTH_KV_URL');
  if (!options.client && !url) return undefined;
  const prefix = (options.prefix ?? value(env, 'BERTH_KV_PREFIX') ?? '') + (options.namespace ?? 'auth:');
  let client = options.client;
  const owned = !client;
  const redis = (): RedisCommander => {
    if (client) return client;
    const RedisClient = (globalThis as { Bun?: { RedisClient?: new (url: string) => RedisCommander } }).Bun?.RedisClient;
    if (!RedisClient) throw new Error('better-auth-berth: Bun.RedisClient is unavailable; pass `client` when not running on Bun');
    client = new RedisClient(url!);
    return client;
  };
  return createRedisStorage(redis, prefix, () => {
    if (owned && client) {
      client.close?.();
      client = undefined;
    }
  });
}

export function createRedisStorage(redis: () => RedisCommander, prefix: string, close: () => void = () => {}): BerthKVStorage {
  const k = (key: string) => prefix + key;
  return {
    async get(key) {
      return (await redis().send('GET', [k(key)])) ?? null;
    },
    async getAndDelete(key) {
      return (await redis().send('GETDEL', [k(key)])) ?? null;
    },
    async set(key, val, ttl) {
      const args = [k(key), val];
      if (ttl !== undefined && ttl > 0) args.push('EX', String(Math.ceil(ttl)));
      await redis().send('SET', args);
    },
    async delete(key) {
      await redis().send('DEL', [k(key)]);
    },
    // Without MULTI: Bun's client pipelines every caller on one connection, so a transaction
    // could interleave with other requests. Each command is atomic on its own; the TTL is set
    // only when the key is created, and EXPIRE NX covers a key that expired between the two.
    async increment(key, ttl) {
      if (!Number.isInteger(ttl) || ttl <= 0) throw new TypeError('increment ttl must be a positive integer number of seconds');
      const full = k(key);
      const c = redis();
      await c.send('SET', [full, '0', 'EX', String(ttl), 'NX']);
      const count = Number(await c.send('INCR', [full]));
      await c.send('EXPIRE', [full, String(ttl), 'NX']);
      return count;
    },
    close,
  };
}
