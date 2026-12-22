import "dotenv/config";
import { z } from "zod";

const booleanEnv = z
  .string()
  .optional()
  .transform((val) => val?.toLowerCase() === "true" || val === "1");

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(8000),
  BASE_DOMAIN: z.string().trim().toLowerCase().default("localhost"),
  AWS_REGION: z.string().min(1).default("us-east-1"),
  AWS_S3_BUCKET: z.string().min(1, "AWS_S3_BUCKET is required"),
  S3_ENDPOINT: z.string().optional(),
  S3_FORCE_PATH_STYLE: booleanEnv,
  LATEST_CACHE_TTL_MS: z.coerce.number().int().positive().default(30_000),
  FETCH_TIMEOUT_MS: z.coerce.number().int().positive().default(5_000),
});

export interface ProxyConfig {
  port: number;
  baseDomain: string;
  region: string;
  bucket: string;
  s3Endpoint?: string;
  s3ForcePathStyle: boolean;
  latestCacheTtlMs: number;
  fetchTimeoutMs: number;
}

export function loadConfig(): ProxyConfig {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error(
      "[s3-reverse-proxy] Invalid environment configuration:",
      parsed.error.flatten().fieldErrors
    );
    process.exit(1);
  }

  return {
    port: parsed.data.PORT,
    baseDomain: parsed.data.BASE_DOMAIN,
    region: parsed.data.AWS_REGION,
    bucket: parsed.data.AWS_S3_BUCKET,
    s3Endpoint: parsed.data.S3_ENDPOINT?.replace(/\/+$/, "") || undefined,
    s3ForcePathStyle: parsed.data.S3_FORCE_PATH_STYLE,
    latestCacheTtlMs: parsed.data.LATEST_CACHE_TTL_MS,
    fetchTimeoutMs: parsed.data.FETCH_TIMEOUT_MS,
  };
}

export function getBucketBaseUrl(config: ProxyConfig): string {
  if (config.s3Endpoint) {
    if (config.s3ForcePathStyle) {
      return `${config.s3Endpoint}/${config.bucket}`;
    }
    const endpointUrl = new URL(config.s3Endpoint);
    return `${endpointUrl.protocol}//${config.bucket}.${endpointUrl.host}`;
  }
  return `https://${config.bucket}.s3.${config.region}.amazonaws.com`;
}
