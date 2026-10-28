/** Structural subset of `@evumi/berth/worker`, so this package does not depend on it. */
export interface WorkerContext {
  readonly request: Request;
}
export type WorkerNext<C extends WorkerContext> = (context?: C) => Promise<Response>;

export interface AuthHandler {
  handler(request: Request): Promise<Response>;
}

/** Route function: `export const GET = toWorkerHandler(auth); export const POST = GET`. */
export function toWorkerHandler(auth: AuthHandler) {
  return (context: WorkerContext): Promise<Response> => auth.handler(context.request);
}

export interface InterceptorOptions {
  /** Must equal better-auth's `basePath`. Default `/api/auth`. */
  basePath?: string;
}

/**
 * `__interceptor__.ts` default export for inline Workers, whose file routes have no catch-all.
 * Every request passes the interceptor, so `/api/auth/**` is answered here and anything else
 * continues to the matched function (or the 404 fallback).
 */
export function betterAuthInterceptor<C extends WorkerContext>(auth: AuthHandler, options: InterceptorOptions = {}) {
  const base = normalizeBase(options.basePath ?? '/api/auth');
  return (context: C, next: WorkerNext<C>): Promise<Response> =>
    matchesBase(new URL(context.request.url).pathname, base) ? auth.handler(context.request) : next(context);
}

function normalizeBase(path: string): string {
  const p = path.startsWith('/') ? path : `/${path}`;
  return p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p;
}

export function matchesBase(pathname: string, base: string): boolean {
  return pathname === base || pathname.startsWith(`${base}/`);
}
