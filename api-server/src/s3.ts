import { PutObjectCommand, S3Client, type S3ClientConfig } from "@aws-sdk/client-s3";
import type { AppConfig } from "./config";

const SAFE_SEGMENT_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

export class S3PointerService {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: AppConfig["aws"]) {
    this.bucket = config.s3Bucket;
    const clientConfig: S3ClientConfig = {
      region: config.region,
      forcePathStyle: config.s3ForcePathStyle,
    };

    if (config.s3Endpoint) {
      clientConfig.endpoint = config.s3Endpoint;
    }

    if (config.accessKeyId && config.secretAccessKey) {
      clientConfig.credentials = {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      };
    }

    this.client = new S3Client(clientConfig);
  }

  async setLatestDeployment(slug: string, deploymentId: string): Promise<void> {
    if (!this.bucket) {
      throw new Error("AWS_S3_BUCKET is not configured on api-server.");
    }
    if (!SAFE_SEGMENT_REGEX.test(slug) || slug.includes("..")) {
      throw new Error(`Invalid project slug for S3 pointer: "${slug}"`);
    }
    if (!SAFE_SEGMENT_REGEX.test(deploymentId) || deploymentId.includes("..")) {
      throw new Error(`Invalid deploymentId for S3 pointer: "${deploymentId}"`);
    }

    const key = `__outputs/${slug}/latest.json`;
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: JSON.stringify({ deploymentId }, null, 2),
        ContentType: "application/json",
        CacheControl: "no-cache, no-store, must-revalidate",
      })
    );
  }
}
