# Security Policy

## Supported Versions

Security fixes are released on the latest minor release line of `@evumi/better-auth-berth`. Older release lines do not receive backports.

| Version | Supported |
| --- | --- |
| Latest `0.1.x` | Yes |
| `< 0.1.0` | No |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues, discussions, or pull requests.**

Report vulnerabilities privately using [GitHub Private Vulnerability Reporting](https://github.com/evumi/better-auth-berth/security/advisories/new) on this repository.

Please include as much of the following as possible:

- Affected entry point or module (`@evumi/better-auth-berth`, `/drizzle`, `/libsql`, `/bun`, `/s3`) and exact package version / commit SHA
- Clear reproduction steps or a minimal proof of concept
- Impact assessment (e.g., auth/session bypass, rate-limit bypass, IP spoofing via `trustedProxies`, credential exposure)
- Any suggested mitigation or patch

### Response Expectations

- **Initial acknowledgment**: within 3 business days
- **Triage & severity assessment**: within 7 business days
- **Fix & coordinated disclosure**: critical and high-severity issues are prioritized for a patch release; reporters are credited in the advisory unless they prefer anonymity

## Security & Data Handling Boundaries

- **No telemetry or external reporting**: `@evumi/better-auth-berth` is a self-contained adapter library that runs solely within your application runtime. It collects no telemetry and communicates only with the database, KV (Valkey), and S3 endpoints configured by your environment.
- **Server-side S3 credentials**: `berthS3Config()` and `createBerthS3()` read `BERTH_S3_*` server credentials; never expose these credentials to browsers—issue presigned URLs instead.
- **Reverse-proxy trust**: `trustedProxies` controls which hops better-auth strips from `x-forwarded-for`. Configure only actual proxy addresses or CIDRs in front of your app, never broad client ranges.
- **Session durability**: When Berth KV is enabled, `withBerth()` sets `session.storeSessionInDatabase: true` by default so KV exhaustion or resets do not silently drop active sessions.
