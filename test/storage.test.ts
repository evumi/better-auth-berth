import { describe, expect, test } from 'bun:test';
import { berthKVStorage, createRedisStorage, type RedisCommander } from '../src/storage.js';
import { FakeRedis } from './fake-redis.js';

describe('berthKVStorage', () => {
  test('is off without BERTH_KV_URL', () => {
    expect(berthKVStorage({ env: {} })).toBeUndefined();
  });

  test('prefixes keys with BERTH_KV_PREFIX and the namespace', async () => {
    const redis = new FakeRedis();
    const s = berthKVStorage({ env: { BERTH_KV_PREFIX: 'e:env1:' }, client: redis })!;
    await s.set('session:a', 'v');
    expect([...redis.data.keys()]).toEqual(['e:env1:auth:session:a']);
    expect(await s.get('session:a')).toBe('v');
  });

  test('does not close a client it did not open', () => {
    let closed = false;
    const client: RedisCommander = { send: async () => null, close: () => { closed = true; } };
    berthKVStorage({ env: {}, client })!.close();
    expect(closed).toBe(false);
  });
});

describe('redis storage semantics', () => {
  const setup = () => {
    const redis = new FakeRedis();
    return { redis, s: createRedisStorage(() => redis, 'p:') };
  };

  test('get of a missing key is null', async () => {
    const { s } = setup();
    expect(await s.get('nope')).toBeNull();
    expect(await s.getAndDelete('nope')).toBeNull();
  });

  test('set honours ttl in seconds and rounds fractions up', async () => {
    const { redis, s } = setup();
    await s.set('a', '1', 1.2);
    expect(redis.ttl('p:a')).toBe(2);
    redis.now = 2000;
    expect(await s.get('a')).toBeNull();
    await s.set('b', '1');
    expect(redis.ttl('p:b')).toBeUndefined();
  });

  test('getAndDelete returns the value once', async () => {
    const { s } = setup();
    await s.set('v', 'token');
    expect(await s.getAndDelete('v')).toBe('token');
    expect(await s.getAndDelete('v')).toBeNull();
  });

  test('increment starts at 1, keeps the window from creation, then restarts', async () => {
    const { redis, s } = setup();
    expect(await s.increment('rl', 10)).toBe(1);
    redis.now = 6000;
    expect(await s.increment('rl', 10)).toBe(2);
    expect(redis.ttl('p:rl')).toBe(4); // not extended by later increments
    redis.now = 10_000;
    expect(await s.increment('rl', 10)).toBe(1);
    expect(redis.ttl('p:rl')).toBe(10);
  });

  test('increment never leaves a counter without a ttl', async () => {
    const redis = new FakeRedis();
    // The key expires between SET NX (which saw it alive) and INCR (which recreates it).
    const racing: RedisCommander = {
      async send(cmd, args) {
        if (cmd === 'INCR') redis.data.delete(args[0]!);
        return redis.send(cmd, args);
      },
    };
    await redis.send('SET', ['p:rl', '5', 'EX', '1']);
    const s = createRedisStorage(() => racing, 'p:');
    expect(await s.increment('rl', 30)).toBe(1);
    expect(redis.ttl('p:rl')).toBe(30);
  });

  test('increment rejects a non-positive ttl', async () => {
    const { s } = setup();
    expect(s.increment('rl', 0)).rejects.toThrow(TypeError);
  });
});

// CI runs these against valkey/valkey:9.0.6 with Berth's environment ACL.
const kvURL = process.env.BERTH_TEST_KV_URL;
describe.skipIf(!kvURL)('real Valkey', () => {
  test('all commands are allowed and behave', async () => {
    const s = berthKVStorage({ env: { BERTH_KV_URL: kvURL, BERTH_KV_PREFIX: process.env.BERTH_TEST_KV_PREFIX ?? 'e:test:' }, namespace: `t${Date.now()}:` })!;
    try {
      await s.set('k', 'v', 30);
      expect(await s.get('k')).toBe('v');
      expect(await s.getAndDelete('k')).toBe('v');
      expect(await s.get('k')).toBeNull();
      expect(await s.increment('n', 30)).toBe(1);
      expect(await s.increment('n', 30)).toBe(2);
      await s.delete('n');
      expect(await s.get('n')).toBeNull();
    } finally {
      s.close();
    }
  });
});
