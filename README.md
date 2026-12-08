# @evumi/better-auth-berth

**English** | [简体中文](README.zh-CN.md)

Run [better-auth](https://www.better-auth.com) on [Berth](https://github.com/evumi/berth): bind the environment's libSQL or Worker-local SQLite database, use project KV (Valkey) as `secondaryStorage`, mount Worker handlers, and access bound S3 object storage.

This package does not reimplement a database adapter: better-auth's built-in SQLite (Kysely) and Drizzle adapters are already sufficient. `@evumi/better-auth-berth` simply wires Berth's injected environment variables and platform capabilities into them.

```sh
bun add @evumi/better-auth-berth better-auth
# Optional, depending on your database setup:
bun add drizzle-orm @libsql/client           # Drizzle (default in templates)
bun add @libsql/client @libsql/kysely-libsql # Without an ORM, via better-auth's built-in Kysely adapter
```

| Entry point | Exports | Runtime |
|---|---|---|
| `@evumi/better-auth-berth` | `withBerth`, `berthKVStorage`, `toWorkerHandler`, `betterAuthInterceptor`, `resolveBerthDatabase` | Node ≥ 20 / Bun (KV needs Bun or a custom client) |
| `/drizzle` | `createBerthDrizzle({ schema })` | Node / Bun |
| `/libsql` | `berthLibsqlDatabase()`, `createBerthLibsqlClient()` | Node / Bun |
| `/bun` | `openBerthSqlite()` (`bun:sqlite`) | Bun |
| `/s3` | `berthS3Config()`, `createBerthS3()` (`Bun.S3Client`) | Config: any; client: Bun |

## Usage

```ts
// src/lib/auth.ts
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { withBerth } from '@evumi/better-auth-berth';
import { createBerthDrizzle } from '@evumi/better-auth-berth/drizzle';
import * as schema from '@/db/schema';

export const db = createBerthDrizzle({ schema });

export const auth = betterAuth(withBerth({
  database: drizzleAdapter(db, { provider: 'sqlite' }),
  emailAndPassword: { enabled: true },
}));
```

`withBerth` only fills in Berth-specific defaults. Values already provided in `options` win; `session`, `rateLimit`, and `advanced` are merged one level deep:

| Field | Value |
|---|---|
| `baseURL` | `BETTER_AUTH_URL`, otherwise `BERTH_PUBLIC_URL` |
| `trustedOrigins` | Origin of `baseURL` |
| `secondaryStorage` | Berth KV (`BERTH_KV_URL`, `BERTH_KV_PREFIX`) when project `kv` is enabled; unset otherwise |
| `session.storeSessionInDatabase` | `true` when KV is enabled. Project KV defaults to 64 MB with `noeviction` and rejects writes when full; storing sessions in the database as well prevents a full or flushed KV from logging users out |
| `rateLimit.storage` | `secondary-storage` when KV is enabled, otherwise `database` |
| `advanced.ipAddress.trustedProxies` | Set only when `trustedProxies` is passed |

Second argument: `{ env?, kv?: false | { url, prefix, namespace, client }, trustedProxies? }`. KV keys are formatted as `BERTH_KV_PREFIX + namespace + key`, with `namespace` defaulting to `auth:`.

### Database selection

`resolveBerthDatabase()` resolves in this order:

1. `LIBSQL_URL` is set: uses libSQL (`LIBSQL_AUTH_TOKEN` is optional). The URL is preserved as-is: Berth's managed `sqld` injects `http://`, while hosted services like Turso use `libsql://` for TLS and must not be rewritten.
2. `BERTH_WORKER_DATABASE=libsql` without `LIBSQL_URL`: throws an error rather than silently falling back to a local file.
3. Otherwise local SQLite: `BERTH_SQLITE_PATH` (on a Worker volume, `/data/worker.sqlite`), falling back to `./berth.sqlite`.

Three ways to connect:

```ts
// Drizzle: app tables and auth tables share one client; migrate with drizzle-kit
drizzleAdapter(createBerthDrizzle({ schema }), { provider: 'sqlite' })

// Kysely: works with `npx @better-auth/cli migrate` or getMigrations()
import { berthLibsqlDatabase } from '@evumi/better-auth-berth/libsql';
betterAuth(withBerth({ database: berthLibsqlDatabase() }))

// Local SQLite for inline Workers (WAL, synchronous=FULL, busy_timeout 5s)
import { openBerthSqlite } from '@evumi/better-auth-berth/bun';
betterAuth(withBerth({ database: openBerthSqlite() }))
```

Each libSQL interactive transaction holds a Hrana stream; avoid calling external APIs inside transactions.

### Mounting handlers

TanStack Start (Worker fullstack mode or standard service):

```ts
// src/routes/api/auth/$.ts
import { createFileRoute } from '@tanstack/react-router';
import { auth } from '@/lib/auth';

export const Route = createFileRoute('/api/auth/$')({
  server: { handlers: { GET: ({ request }) => auth.handler(request), POST: ({ request }) => auth.handler(request) } },
});
```

Inline Worker: file routes do not currently support catch-all paths, so mount via an interceptor. Every request (including 404s) passes through it:

```ts
// __interceptor__.ts
import { betterAuthInterceptor } from '@evumi/better-auth-berth';
import { auth } from '@/lib/auth';

export default betterAuthInterceptor(auth, { basePath: '/api/auth' });
```

If you already have an interceptor, call `authInterceptor(ctx, next)` first inside your own handler. When the platform supports catch-all routes, you can also export `export const GET = toWorkerHandler(auth)`.

### KV

`berthKVStorage()` uses Bun's built-in `RedisClient` and connects lazily on first use. Outside Bun, pass any client implementing `send(command, args)`:

```ts
import Redis from 'ioredis';
const redis = new Redis(process.env.BERTH_KV_URL!);
berthKVStorage({ client: { send: (cmd, args) => redis.call(cmd, ...args) } });
```

| Method | Redis / Valkey command |
|---|---|
| `get` / `delete` | `GET` / `DEL` |
| `set(k, v, ttl)` | `SET k v EX ttl` |
| `getAndDelete` | `GETDEL` |
| `increment(k, ttl)` | `SET k 0 EX ttl NX` → `INCR` → `EXPIRE k ttl NX` |

`increment` avoids `MULTI`: Bun's client pipelines all requests over a single connection, so transactions could interleave with other requests' commands. Each of the three commands is atomic on its own; TTL is set only on creation (the fixed window better-auth expects), and `EXPIRE NX` covers the race where a key expires between commands. CI verifies all commands against Berth's environment ACL.

Release the connection when a Worker stops:

```ts
export async function onStop() { (auth.options.secondaryStorage as BerthKVStorage | undefined)?.close(); }
```

### Client IP

better-auth trusts only a single-value `x-forwarded-for` header by default. Behind multiple reverse proxies, pass their addresses in `trustedProxies` so better-auth skips them right-to-left when resolving the client IP. Do not include broad CIDR ranges that cover end users.

### Object storage

```ts
import { createBerthS3 } from '@evumi/better-auth-berth/s3';
const s3 = createBerthS3(); // BERTH_S3_*, path-style
await s3.write('avatars/1.png', bytes, { type: 'image/png' });
const url = s3.presign('avatars/1.png', { expiresIn: 3600 });
```

For other S3 SDKs, call `berthS3Config()` to read the configuration. These credentials are server-side only; hand browsers presigned URLs instead.

## Development

```sh
bun install
bun run typecheck
bun test        # Unit tests + end-to-end tests against local SQLite / libSQL files
bun run build
```

Setting `BERTH_TEST_KV_URL` (plus `BERTH_TEST_KV_PREFIX`) and `BERTH_TEST_LIBSQL_URL` enables additional integration tests against real Valkey and `sqld` instances. CI runs the exact same container images Berth deploys; see `.github/workflows/ci.yml`.

## Releasing

Update `version` in `package.json`, merge to `main`, and push a matching tag:

```sh
git tag v0.1.3 && git push origin v0.1.3
```

`release.yml` validates the tag, runs checks and tests, and publishes to npm with provenance (`--provenance`). Prerelease versions containing `-` (such as `0.2.0-beta.1`) are published to the `next` dist-tag. Requires the `NPM_TOKEN` repository secret.

## Security & Privacy

This library runs solely inside your own application and collects no telemetry or usage data. Please report security vulnerabilities privately as described in [SECURITY.md](SECURITY.md) rather than opening a public issue.

## License

[MIT](LICENSE)
