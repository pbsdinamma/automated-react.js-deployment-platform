import fs from "node:fs";
import path from "node:path";
import { PutObjectCommand, S3Client, type S3ClientConfig } from "@aws-sdk/client-s3";
import mime from "mime-types";
import type { DeploymentLogger } from "./logger";

export interface S3UploadConfig {
  bucket: string;
  region: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  endpoint?: string;
  forcePathStyle: boolean;
}

const SAFE_SEGMENT_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

function assertSafeKeySegment(label: string, value: string): void {
  if (!SAFE_SEGMENT_REGEX.test(value) || value.includes("..")) {
    throw new Error(`Invalid ${label} for S3 key prefix: "${value}"`);
  }
}

export function createS3Client(config: S3UploadConfig): S3Client {
  const clientConfig: S3ClientConfig = {
    region: config.region,
    forcePathStyle: config.forcePathStyle,
  };

  if (config.endpoint) {
    clientConfig.endpoint = config.endpoint;
  }

  // Only pass static credentials when both are provided so ECS Task IAM roles work natively.
  if (config.accessKeyId && config.secretAccessKey) {
    clientConfig.credentials = {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    };
  }

  return new S3Client(clientConfig);
}

async function collectFilesRecursively(rootDir: string, currentDir = rootDir): Promise<string[]> {
  const entries = await fs.promises.readdir(currentDir, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      const nested = await collectFilesRecursively(rootDir, fullPath);
      files.push(...nested);
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }

  return files;
}

function resolveContentType(filePath: string): string {
  const detected = mime.contentType(path.extname(filePath));
  if (detected) {
    return detected;
  }
  const fallback = mime.lookup(filePath);
  return fallback || "application/octet-stream";
}

function cacheControlForFile(relativeKey: string): string {
  // Never cache HTML entrypoint aggressively so new deployments/rollbacks appear immediately.
  if (relativeKey === "index.html" || relativeKey.endsWith(".html")) {
    return "no-cache, max-age=0, must-revalidate";
  }
  return "public, max-age=31536000, immutable";
}

export async function uploadBuildOutput(params: {
  client: S3Client;
  bucket: string;
  projectId: string;
  deploymentId: string;
  distDir: string;
  logger: DeploymentLogger;
}): Promise<number> {
  const { client, bucket, projectId, deploymentId, distDir, logger } = params;

  assertSafeKeySegment("PROJECT_ID", projectId);
  assertSafeKeySegment("DEPLOYMENT_ID", deploymentId);

  const files = await collectFilesRecursively(distDir);
  if (files.length === 0) {
    throw new Error(`Build output directory "${distDir}" is empty.`);
  }

  logger.log(`Starting upload of ${files.length} file(s) to s3://${bucket}/__outputs/${projectId}/${deploymentId}/`);

  for (const filePath of files) {
    const relativePath = path.relative(distDir, filePath).split(path.sep).join("/");
    const s3Key = `__outputs/${projectId}/${deploymentId}/${relativePath}`;
    const contentType = resolveContentType(filePath);

    logger.log(`Uploading ${relativePath} (${contentType})`);

    const body = fs.createReadStream(filePath);
    try {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: s3Key,
          Body: body,
          ContentType: contentType,
          CacheControl: cacheControlForFile(relativePath),
        })
      );
    } finally {
      if (!body.destroyed) {
        body.on("error", () => {});
        body.destroy();
      }
    }

    logger.log(`Uploaded ${s3Key}`);
  }

  return files.length;
}

export async function updateLatestPointer(params: {
  client: S3Client;
  bucket: string;
  projectId: string;
  deploymentId: string;
  logger: DeploymentLogger;
}): Promise<void> {
  const { client, bucket, projectId, deploymentId, logger } = params;

  assertSafeKeySegment("PROJECT_ID", projectId);
  assertSafeKeySegment("DEPLOYMENT_ID", deploymentId);

  const pointerKey = `__outputs/${projectId}/latest.json`;
  const payload = JSON.stringify({ deploymentId }, null, 2);

  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: pointerKey,
      Body: payload,
      ContentType: "application/json",
      CacheControl: "no-cache, no-store, must-revalidate",
    })
  );

  logger.log(`Updated latest pointer: s3://${bucket}/${pointerKey} -> ${deploymentId}`);
}
