import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { getMigrations } from 'better-auth/db/migration';
import { withBerth } from '../src/index.js';
import { openBerthSqlite } from '../src/bun.js';
import { berthLibsqlDatabase, createBerthLibsqlClient } from '../src/libsql.js';
import { createBerthDrizzle } from '../src/drizzle.js';
import { FakeRedis } from './fake-redis.js';

const dir = mkdtempSync(join(tmpdir(), 'better-auth-berth-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const BASE = 'https://app.test';
const SECRET = 'test-secret-test-secret-test-secret-0123';

async function makeAuth(database: BetterAuthOptions['database'], redis?: FakeRedis) {
  const options = withBerth(
    {
      database,
      secret: SECRET,
      emailAndPassword: { enabled: true },
      rateLimit: { enabled: true, customRules: { '/sign-in/email': { window: 60, max: 2 } } },
    },
    { env: { BERTH_PUBLIC_URL: BASE, BERTH_KV_PREFIX: 'e:test:' }, kv: redis ? { client: redis } : false },
  );
  const { runMigrations } = await getMigrations(options);
  await runMigrations();
  return betterAuth(options);
}

const post = (path: string, body: unknown) =>
  new Request(`${BASE}/api/auth${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE, 'x-forwarded-for': '203.0.113.7' },
    body: JSON.stringify(body),
  });

async function signUpAndIn(auth: Awaited<ReturnType<typeof makeAuth>>, email: string) {
  const up = await auth.handler(post('/sign-up/email', { email, password: 'correct horse battery', name: 'Ada' }));
  expect(up.status).toBe(200);
  const res = await auth.handler(post('/sign-in/email', { email, password: 'correct horse battery' }));
  expect(res.status).toBe(200);
  const cookie = res.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
  expect(session?.user.email).toBe(email);
  return session!;
}

describe('end to end', () => {
  test('bun:sqlite + Berth KV: sessions in both, rate limit counted in KV', async () => {
    const redis = new FakeRedis();
    const auth = await makeAuth(openBerthSqlite({ env: {}, path: join(dir, 'bun.sqlite') }), redis);
    const session = await signUpAndIn(auth, 'kv@example.com');
    const keys = [...redis.data.keys()];
    expect(keys.every(k => k.startsWith('e:test:auth:'))).toBe(true);
    expect(keys.some(k => k.includes(session.session.token))).toBe(true);

    const ctx = await auth.$context;
    const rows = await ctx.adapter.findMany({ model: 'session' });
    // storeSessionInDatabase: the sign-up's automatic session and the sign-in's are both rows.
    expect(rows.map(r => (r as { token: string }).token)).toContain(session.session.token);

    // Two sign-ins are allowed per window; the counter lives in KV, so the third is refused.
    const third = await auth.handler(post('/sign-in/email', { email: 'kv@example.com', password: 'correct horse battery' }));
    const fourth = await auth.handler(post('/sign-in/email', { email: 'kv@example.com', password: 'correct horse battery' }));
    expect([third.status, fourth.status]).toContain(429);
    expect(redis.log.some(([cmd]) => cmd === 'INCR')).toBe(true);
  });

  test('libSQL (file) through the Kysely dialect, no KV', async () => {
    const auth = await makeAuth(berthLibsqlDatabase({ env: { LIBSQL_URL: `file:${join(dir, 'kysely.sqlite')}` } }));
    await signUpAndIn(auth, 'libsql@example.com');
  });

  test('drizzle client reads the same database', async () => {
    const env = { LIBSQL_URL: `file:${join(dir, 'kysely.sqlite')}` };
    const db = createBerthDrizzle({ env });
    const rows = await db.$client.execute('select email from user');
    expect(rows.rows.map(r => r.email)).toContain('libsql@example.com');
    db.$client.close();
    createBerthLibsqlClient({ env }).close();
  });

  // CI runs this against ghcr.io/tursodatabase/libsql-server:v0.24.33, the image Berth deploys.
  const remote = process.env.BERTH_TEST_LIBSQL_URL;
  test.skipIf(!remote)('remote sqld over HTTP', async () => {
    const auth = await makeAuth(berthLibsqlDatabase({ env: { LIBSQL_URL: remote, LIBSQL_AUTH_TOKEN: process.env.BERTH_TEST_LIBSQL_AUTH_TOKEN } }));
    await signUpAndIn(auth, `remote-${Date.now()}@example.com`);
  });
});
