import { defaultEnv, value, type Env } from './env.js';

export interface BerthS3Config {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Berth's S3 endpoint only serves path-style requests. */
  forcePathStyle: true;
}

/**
 * Credentials from the environment's bucket binding (`BERTH_S3_*`), or `undefined` when the
 * app has no binding. Server-side only: give browsers presigned URLs instead.
 */
export function berthS3Config(env: Env = defaultEnv()): BerthS3Config | undefined {
  const endpoint = value(env, 'BERTH_S3_ENDPOINT');
  const bucket = value(env, 'BERTH_S3_BUCKET');
  const accessKeyId = value(env, 'BERTH_S3_ACCESS_KEY_ID');
  const secretAccessKey = value(env, 'BERTH_S3_SECRET_ACCESS_KEY');
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return undefined;
  return { endpoint, bucket, accessKeyId, secretAccessKey, region: value(env, 'BERTH_S3_REGION') ?? 'us-east-1', forcePathStyle: true };
}

/** Bun's native `S3Client` for the bound bucket (path-style is Bun's default). */
export function createBerthS3(env: Env = defaultEnv()): Bun.S3Client {
  const config = berthS3Config(env);
  if (!config) throw new Error('better-auth-berth: no bucket binding; enable storage and bind a bucket to this service, then redeploy');
  const S3Client = (globalThis as { Bun?: { S3Client?: typeof Bun.S3Client } }).Bun?.S3Client;
  if (!S3Client) throw new Error('better-auth-berth: Bun.S3Client is unavailable; use berthS3Config() with another S3 SDK');
  const { forcePathStyle: _, ...options } = config;
  return new S3Client({ ...options, virtualHostedStyle: false });
}
