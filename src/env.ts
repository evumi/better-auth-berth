export type Env = Record<string, string | undefined>;

// Read lazily: Berth injects variables at deployment dispatch, and tests pass their own.
export function defaultEnv(): Env {
  const g = globalThis as { process?: { env: Env }; Bun?: { env: Env } };
  return g.process?.env ?? g.Bun?.env ?? {};
}

export function value(env: Env, key: string): string | undefined {
  const v = env[key]?.trim();
  return v ? v : undefined;
}
