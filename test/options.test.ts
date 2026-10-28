import { describe, expect, test } from 'bun:test';
import { berthBaseURL, libsqlConfig, resolveBerthDatabase, withBerth } from '../src/index.js';
import { berthS3Config } from '../src/s3.js';
import { betterAuthInterceptor, matchesBase, toWorkerHandler } from '../src/handler.js';
import { FakeRedis } from './fake-redis.js';

describe('resolveBerthDatabase', () => {
  test('prefers libSQL and keeps the URL as given', () => {
    expect(resolveBerthDatabase({ env: { LIBSQL_URL: 'http://db:8080', LIBSQL_AUTH_TOKEN: 't' } })).toEqual({ kind: 'libsql', url: 'http://db:8080', authToken: 't' });
    expect(resolveBerthDatabase({ env: { LIBSQL_URL: 'libsql://x.turso.io' } })).toEqual({ kind: 'libsql', url: 'libsql://x.turso.io' });
  });

  test('falls back to the Worker SQLite path', () => {
    expect(resolveBerthDatabase({ env: { BERTH_SQLITE_PATH: '/data/worker.sqlite' } })).toEqual({ kind: 'sqlite', path: '/data/worker.sqlite' });
    expect(resolveBerthDatabase({ env: {} })).toEqual({ kind: 'sqlite', path: './berth.sqlite' });
  });

  test('a libSQL Worker without a URL is an error, not a silent local file', () => {
    expect(() => resolveBerthDatabase({ env: { BERTH_WORKER_DATABASE: 'libsql' } })).toThrow(/LIBSQL_URL/);
  });

  test('libsqlConfig maps a file path', () => {
    expect(libsqlConfig({ kind: 'sqlite', path: '/data/a.sqlite' })).toEqual({ url: 'file:/data/a.sqlite' });
    expect(libsqlConfig({ kind: 'sqlite', path: ':memory:' })).toEqual({ url: ':memory:' });
  });
});

describe('withBerth', () => {
  test('baseURL from BETTER_AUTH_URL, then BERTH_PUBLIC_URL', () => {
    expect(berthBaseURL({ BERTH_PUBLIC_URL: 'https://app.example.com/' })).toBe('https://app.example.com');
    expect(berthBaseURL({ BETTER_AUTH_URL: 'https://a.test', BERTH_PUBLIC_URL: 'https://b.test' })).toBe('https://a.test');
  });

  test('without KV everything stays in the database', () => {
    const o = withBerth({ emailAndPassword: { enabled: true } }, { env: { BERTH_PUBLIC_URL: 'https://app.test/x' } });
    expect(o.baseURL).toBe('https://app.test/x');
    expect(o.trustedOrigins).toEqual(['https://app.test']);
    expect(o.secondaryStorage).toBeUndefined();
    expect(o.rateLimit).toEqual({ storage: 'database' });
    expect(o.session).toBeUndefined();
    expect(o.emailAndPassword).toEqual({ enabled: true });
  });

  test('with KV: secondary storage, sessions also in the database', () => {
    const o = withBerth({ session: { expiresIn: 60 } }, { env: {}, kv: { client: new FakeRedis() } });
    expect(o.secondaryStorage).toBeDefined();
    expect(o.session).toEqual({ storeSessionInDatabase: true, expiresIn: 60 });
    expect(o.rateLimit?.storage).toBe('secondary-storage');
  });

  test('explicit options win', () => {
    const o = withBerth(
      { baseURL: 'https://mine.test', trustedOrigins: [], session: { storeSessionInDatabase: false }, rateLimit: { storage: 'memory' } },
      { env: { BERTH_PUBLIC_URL: 'https://other.test' }, kv: { client: new FakeRedis() } },
    );
    expect(o.baseURL).toBe('https://mine.test');
    expect(o.trustedOrigins).toEqual([]);
    expect(o.session?.storeSessionInDatabase).toBe(false);
    expect(o.rateLimit?.storage).toBe('memory');
  });

  test('kv: false opts out', () => {
    expect(withBerth({}, { env: { BERTH_KV_URL: 'redis://x' }, kv: false }).secondaryStorage).toBeUndefined();
  });

  test('trusted proxies merge into advanced.ipAddress', () => {
    const o = withBerth({ advanced: { useSecureCookies: true, ipAddress: { ipv6Subnet: 48 } } }, { env: {}, trustedProxies: ['10.0.0.1'] });
    expect(o.advanced).toEqual({ useSecureCookies: true, ipAddress: { trustedProxies: ['10.0.0.1'], ipv6Subnet: 48 } });
  });
});

describe('handlers', () => {
  const auth = { handler: async (r: Request) => new Response(`auth ${new URL(r.url).pathname}`) };
  const next = async () => new Response('next');
  const ctx = (path: string) => ({ request: new Request(`https://app.test${path}`) });

  test('interceptor answers only under basePath', async () => {
    const i = betterAuthInterceptor(auth);
    expect(await (await i(ctx('/api/auth/sign-in/email'), next)).text()).toBe('auth /api/auth/sign-in/email');
    expect(await (await i(ctx('/api/auth'), next)).text()).toBe('auth /api/auth');
    expect(await (await i(ctx('/api/authx'), next)).text()).toBe('next');
    expect(await (await i(ctx('/'), next)).text()).toBe('next');
  });

  test('custom basePath is normalised', () => {
    expect(matchesBase('/auth/x', '/auth')).toBe(true);
    expect(matchesBase('/authz', '/auth')).toBe(false);
  });

  test('route handler passes the request through', async () => {
    expect(await (await toWorkerHandler(auth)(ctx('/api/auth/ok'))).text()).toBe('auth /api/auth/ok');
  });
});

describe('berthS3Config', () => {
  test('needs a complete binding', () => {
    expect(berthS3Config({ BERTH_S3_ENDPOINT: 'https://s3.test' })).toBeUndefined();
    expect(berthS3Config({
      BERTH_S3_ENDPOINT: 'https://s3.test', BERTH_S3_BUCKET: 'b', BERTH_S3_ACCESS_KEY_ID: 'k', BERTH_S3_SECRET_ACCESS_KEY: 's',
    })).toEqual({ endpoint: 'https://s3.test', bucket: 'b', accessKeyId: 'k', secretAccessKey: 's', region: 'us-east-1', forcePathStyle: true });
  });
});
