// Zero-dependency S3 bucket initializer for local MinIO (uses Node.js 20 built-ins + SigV4).
import crypto from "node:crypto";

const endpoint = (process.env.MINIO_ENDPOINT || "http://minio:9000").replace(/\/+$/, "");
const accessKey = process.env.MINIO_ROOT_USER || "minioadmin";
const secretKey = process.env.MINIO_ROOT_PASSWORD || "minioadmin";
const bucket = process.env.MINIO_BUCKET || "deploy-outputs";
const region = process.env.AWS_REGION || "us-east-1";

function sha256Hex(data) {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function hmac(key, data) {
  return crypto.createHmac("sha256", key).update(data).digest();
}

function signRequest({ method, path, query = "", body = "", contentType }) {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const host = new URL(endpoint).host;
  const payloadHash = sha256Hex(body);

  const headers = {
    host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  if (contentType) {
    headers["content-type"] = contentType;
  }

  const sortedKeys = Object.keys(headers).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${headers[k]}\n`).join("");
  const signedHeaders = sortedKeys.join(";");
  const canonicalRequest = [method, path, query, canonicalHeaders, signedHeaders, payloadHash].join("\n");

  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");

  const kDate = hmac(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = crypto.createHmac("sha256", kSigning).update(stringToSign).digest("hex");

  return {
    ...headers,
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

async function waitForMinio(maxAttempts = 30) {
  for (let i = 1; i <= maxAttempts; i++) {
    try {
      const res = await fetch(`${endpoint}/minio/health/live`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return;
    } catch {
      // Retry until MinIO finishes booting.
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`MinIO did not become ready at ${endpoint}`);
}

async function main() {
  await waitForMinio();

  const bucketPath = `/${bucket}`;
  const createRes = await fetch(`${endpoint}${bucketPath}`, {
    method: "PUT",
    headers: signRequest({ method: "PUT", path: bucketPath }),
  });
  if (!createRes.ok && createRes.status !== 409) {
    throw new Error(`CreateBucket failed (${createRes.status}): ${await createRes.text()}`);
  }

  const policy = JSON.stringify({
    Version: "2012-10-17",
    Statement: [
      {
        Effect: "Allow",
        Principal: { AWS: ["*"] },
        Action: ["s3:GetObject"],
        Resource: [`arn:aws:s3:::${bucket}/*`],
      },
    ],
  });

  const policyRes = await fetch(`${endpoint}${bucketPath}?policy=`, {
    method: "PUT",
    headers: signRequest({
      method: "PUT",
      path: bucketPath,
      query: "policy=",
      body: policy,
      contentType: "application/json",
    }),
    body: policy,
  });
  if (!policyRes.ok) {
    throw new Error(`PutBucketPolicy failed (${policyRes.status}): ${await policyRes.text()}`);
  }

  console.log(`MinIO bucket '${bucket}' initialized with public read.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
