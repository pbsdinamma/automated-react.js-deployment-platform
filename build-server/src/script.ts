import "dotenv/config";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { BuildLogProducer } from "./kafka";
import { DeploymentLogger, LineSplitter } from "./logger";
import { createS3Client, updateLatestPointer, uploadBuildOutput } from "./s3";

const booleanEnv = z
  .string()
  .optional()
  .transform((val) => val?.toLowerCase() === "true" || val === "1");

const envSchema = z.object({
  GIT_REPOSITORY_URL: z
    .string()
    .url()
    .refine(
      (url) => url.startsWith("https://") || url.startsWith("http://"),
      "GIT_REPOSITORY_URL must use http:// or https://"
    ),
  PROJECT_ID: z.string().min(1, "PROJECT_ID is required"),
  DEPLOYMENT_ID: z.string().min(1, "DEPLOYMENT_ID is required"),
  AWS_REGION: z.string().min(1).default("us-east-1"),
  AWS_S3_BUCKET: z.string().min(1, "AWS_S3_BUCKET is required"),
  AWS_ACCESS_KEY_ID: z.string().optional(),
  AWS_SECRET_ACCESS_KEY: z.string().optional(),
  S3_ENDPOINT: z.string().optional(),
  S3_FORCE_PATH_STYLE: booleanEnv,
  KAFKA_BROKERS: z.string().optional(),
  KAFKA_BROKER: z.string().optional(),
  KAFKA_TOPIC: z.string().default("container-logs"),
  KAFKA_CLIENT_ID: z.string().default("build-server"),
  KAFKA_SSL: booleanEnv,
  KAFKA_SASL_MECHANISM: z
    .enum(["plain", "scram-sha-256", "scram-sha-512"])
    .optional()
    .or(z.literal("").transform(() => undefined)),
  KAFKA_SASL_USERNAME: z.string().optional(),
  KAFKA_SASL_PASSWORD: z.string().optional(),
  OUTPUT_DIR: z.string().default("/home/app/output"),
  BUILD_TIMEOUT_MS: z.coerce.number().int().positive().default(600_000),
});

let activeChild: ChildProcess | null = null;
let shuttingDown = false;

function resolveBrokers(parsed: z.infer<typeof envSchema>): string[] {
  const raw = parsed.KAFKA_BROKERS || parsed.KAFKA_BROKER || "localhost:9092";
  const brokers = raw
    .split(",")
    .map((b) => b.trim())
    .filter(Boolean);
  if (brokers.length === 0) {
    throw new Error("At least one Kafka broker must be configured via KAFKA_BROKERS");
  }
  return brokers;
}

function runCommand(params: {
  command: string;
  args: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs: number;
  logger: DeploymentLogger;
  stepName: string;
}): Promise<void> {
  const { command, args, cwd, env, timeoutMs, logger, stepName } = params;

  return new Promise((resolve, reject) => {
    logger.log(`> [${stepName}] ${command} ${args.join(" ")}`);

    const child = spawn(command, args, {
      cwd,
      env: env ?? process.env,
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
    });
    activeChild = child;

    const stdoutSplitter = new LineSplitter();
    const stderrSplitter = new LineSplitter();

    const timer = setTimeout(() => {
      logger.log(`[${stepName}] Timed out after ${timeoutMs}ms; terminating process...`);
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutSplitter.push(chunk, (line) => logger.log(line));
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderrSplitter.push(chunk, (line) => logger.log(line));
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      activeChild = null;
      reject(new Error(`[${stepName}] Failed to spawn "${command}": ${err.message}`));
    });

    child.on("close", (code, signal) => {
      clearTimeout(timer);
      activeChild = null;
      stdoutSplitter.flush((line) => logger.log(line));
      stderrSplitter.flush((line) => logger.log(line));

      if (code === 0) {
        resolve();
      } else {
        const reason = signal ? `terminated by signal ${signal}` : `exited with code ${code}`;
        reject(new Error(`[${stepName}] ${reason}`));
      }
    });
  });
}

function resolveBuildOutputDir(projectDir: string): string {
  const candidates = ["dist", "build"];
  for (const dirName of candidates) {
    const candidate = path.join(projectDir, dirName);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      return candidate;
    }
  }
  throw new Error(
    `Build output directory not found in ${projectDir}. Expected either "dist/" or "build/".`
  );
}

async function main(): Promise<void> {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error("[build-server] Invalid environment configuration:", parsed.error.flatten().fieldErrors);
    process.exit(1);
  }

  const env = parsed.data;
  const brokers = resolveBrokers(env);
  const outputDir = path.resolve(env.OUTPUT_DIR);

  const producer = new BuildLogProducer({
    brokers,
    clientId: `${env.KAFKA_CLIENT_ID}-${env.DEPLOYMENT_ID}`,
    topic: env.KAFKA_TOPIC,
    ssl: env.KAFKA_SSL,
    saslMechanism: env.KAFKA_SASL_MECHANISM,
    saslUsername: env.KAFKA_SASL_USERNAME,
    saslPassword: env.KAFKA_SASL_PASSWORD,
  });

  const logger = new DeploymentLogger(env.DEPLOYMENT_ID, producer);

  const handleSignal = (signal: NodeJS.Signals) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.warn(`[build-server] Received ${signal}, aborting build...`);
    if (activeChild) {
      activeChild.kill("SIGTERM");
    }
  };
  process.once("SIGTERM", handleSignal);
  process.once("SIGINT", handleSignal);

  let exitCode = 0;

  try {
    await producer.connect();
    await logger.logAndFlush(
      `Build started for project "${env.PROJECT_ID}" (deployment ${env.DEPLOYMENT_ID})`,
      "IN_PROGRESS"
    );

    if (fs.existsSync(outputDir)) {
      await fs.promises.rm(outputDir, { recursive: true, force: true });
    }
    await fs.promises.mkdir(path.dirname(outputDir), { recursive: true });

    await runCommand({
      command: "git",
      args: ["clone", "--depth", "1", env.GIT_REPOSITORY_URL, outputDir],
      timeoutMs: env.BUILD_TIMEOUT_MS,
      logger,
      stepName: "clone",
    });

    const packageJsonPath = path.join(outputDir, "package.json");
    if (!fs.existsSync(packageJsonPath)) {
      throw new Error("Cloned repository does not contain a package.json at the root.");
    }

    const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";

    // Force devDependencies to install even if the container sets NODE_ENV=production.
    await runCommand({
      command: npmCommand,
      args: ["install", "--include=dev", "--no-audit", "--no-fund"],
      cwd: outputDir,
      env: { ...process.env, NODE_ENV: "development" },
      timeoutMs: env.BUILD_TIMEOUT_MS,
      logger,
      stepName: "install",
    });

    await runCommand({
      command: npmCommand,
      args: ["run", "build"],
      cwd: outputDir,
      env: { ...process.env, NODE_ENV: "production" },
      timeoutMs: env.BUILD_TIMEOUT_MS,
      logger,
      stepName: "build",
    });

    const buildOutputDir = resolveBuildOutputDir(outputDir);
    logger.log(`Detected build output directory: ${buildOutputDir}`);

    const s3Client = createS3Client({
      bucket: env.AWS_S3_BUCKET,
      region: env.AWS_REGION,
      accessKeyId: env.AWS_ACCESS_KEY_ID || undefined,
      secretAccessKey: env.AWS_SECRET_ACCESS_KEY || undefined,
      endpoint: env.S3_ENDPOINT || undefined,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
    });

    const uploadedCount = await uploadBuildOutput({
      client: s3Client,
      bucket: env.AWS_S3_BUCKET,
      projectId: env.PROJECT_ID,
      deploymentId: env.DEPLOYMENT_ID,
      distDir: buildOutputDir,
      logger,
    });

    await updateLatestPointer({
      client: s3Client,
      bucket: env.AWS_S3_BUCKET,
      projectId: env.PROJECT_ID,
      deploymentId: env.DEPLOYMENT_ID,
      logger,
    });

    await logger.logAndFlush(`Uploaded ${uploadedCount} artifact(s) successfully.`);
    // Final "Done" event signals READY status to api-server consumers.
    await logger.logAndFlush("Done", "READY");
  } catch (err) {
    exitCode = 1;
    const message = err instanceof Error ? err.message : String(err);
    await logger.logAndFlush(`Build failed: ${message}`, "FAIL");
  } finally {
    await logger.flush();
    await producer.disconnect();
    process.exit(exitCode);
  }
}

void main();
