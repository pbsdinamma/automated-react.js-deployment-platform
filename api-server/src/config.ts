import "dotenv/config";
import { z } from "zod";

const booleanEnv = z
  .string()
  .optional()
  .transform((val) => val?.toLowerCase() === "true" || val === "1");

const csvEnv = z
  .string()
  .optional()
  .transform((val) =>
    (val ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
  );

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(9000),
  CORS_ORIGIN: z.string().default("*"),
  PROXY_PROTOCOL: z.enum(["http", "https"]).default("http"),
  PROXY_BASE_DOMAIN: z.string().default("localhost:8000"),

  BUILD_RUNNER: z
    .enum(["docker", "ecs"])
    .optional()
    .or(z.literal("").transform(() => undefined)),

  DOCKER_BUILD_IMAGE: z.string().default("react-deploy-build-server:latest"),
  DOCKER_NETWORK: z.string().default("deploy-platform-net"),
  DOCKER_KAFKA_BROKERS: z.string().default("kafka:29092"),
  DOCKER_S3_ENDPOINT: z.string().optional(),
  DOCKER_S3_FORCE_PATH_STYLE: booleanEnv,
  S3_ENDPOINT: z.string().optional(),
  S3_FORCE_PATH_STYLE: booleanEnv,

  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),

  CLICKHOUSE_URL: z.string().url().default("http://localhost:8123"),
  CLICKHOUSE_USERNAME: z.string().default("default"),
  CLICKHOUSE_PASSWORD: z.string().default(""),
  CLICKHOUSE_DATABASE: z.string().default("default"),

  KAFKA_BROKERS: z.string().optional(),
  KAFKA_BROKER: z.string().optional(),
  KAFKA_TOPIC: z.string().default("container-logs"),
  KAFKA_GROUP_ID: z.string().default("api-server-logs-consumer"),
  KAFKA_CLIENT_ID: z.string().default("api-server"),
  KAFKA_SSL: booleanEnv,
  KAFKA_SASL_MECHANISM: z
    .enum(["plain", "scram-sha-256", "scram-sha-512"])
    .optional()
    .or(z.literal("").transform(() => undefined)),
  KAFKA_SASL_USERNAME: z.string().optional(),
  KAFKA_SASL_PASSWORD: z.string().optional(),

  AWS_REGION: z.string().default("us-east-1"),
  AWS_S3_BUCKET: z.string().default(""),
  AWS_ACCESS_KEY_ID: z.string().optional(),
  AWS_SECRET_ACCESS_KEY: z.string().optional(),

  ECS_CLUSTER_ARN: z.string().optional(),
  ECS_TASK_DEFINITION_ARN: z.string().optional(),
  ECS_CONTAINER_NAME: z.string().default("builder-image"),
  ECS_SUBNETS: csvEnv,
  ECS_SECURITY_GROUPS: csvEnv,
  ECS_ASSIGN_PUBLIC_IP: z.enum(["ENABLED", "DISABLED"]).default("ENABLED"),
});

export interface AppConfig {
  nodeEnv: "development" | "test" | "production";
  port: number;
  corsOrigin: string | string[];
  proxyProtocol: "http" | "https";
  proxyBaseDomain: string;
  buildRunner: "docker" | "ecs";
  docker: {
    image: string;
    network: string;
    kafkaBrokers: string;
    s3Endpoint?: string;
    s3ForcePathStyle: boolean;
  };
  clickhouse: {
    url: string;
    username: string;
    password: string;
    database: string;
  };
  kafka: {
    brokers: string[];
    topic: string;
    groupId: string;
    clientId: string;
    ssl: boolean;
    saslMechanism?: "plain" | "scram-sha-256" | "scram-sha-512";
    saslUsername?: string;
    saslPassword?: string;
  };
  aws: {
    region: string;
    s3Bucket: string;
    s3Endpoint?: string;
    s3ForcePathStyle: boolean;
    accessKeyId?: string;
    secretAccessKey?: string;
    ecsClusterArn?: string;
    ecsTaskDefinitionArn?: string;
    ecsContainerName: string;
    ecsSubnets: string[];
    ecsSecurityGroups: string[];
    ecsAssignPublicIp: "ENABLED" | "DISABLED";
  };
}

export function loadConfig(): AppConfig {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error("[api-server] Invalid environment configuration:", parsed.error.flatten().fieldErrors);
    process.exit(1);
  }

  const raw = parsed.data;
  const brokerList = (raw.KAFKA_BROKERS || raw.KAFKA_BROKER || "localhost:9092")
    .split(",")
    .map((b) => b.trim())
    .filter(Boolean);

  if (brokerList.length === 0) {
    throw new Error("At least one Kafka broker must be configured via KAFKA_BROKERS");
  }

  const buildRunner =
    raw.BUILD_RUNNER ?? (raw.NODE_ENV === "development" ? "docker" : "ecs");

  const corsOrigin =
    raw.CORS_ORIGIN === "*"
      ? "*"
      : raw.CORS_ORIGIN.split(",")
          .map((o) => o.trim())
          .filter(Boolean);

  return {
    nodeEnv: raw.NODE_ENV,
    port: raw.PORT,
    corsOrigin,
    proxyProtocol: raw.PROXY_PROTOCOL,
    proxyBaseDomain: raw.PROXY_BASE_DOMAIN,
    buildRunner,
    docker: {
      image: raw.DOCKER_BUILD_IMAGE,
      network: raw.DOCKER_NETWORK,
      kafkaBrokers: raw.DOCKER_KAFKA_BROKERS,
      s3Endpoint: raw.DOCKER_S3_ENDPOINT || undefined,
      s3ForcePathStyle: raw.DOCKER_S3_FORCE_PATH_STYLE,
    },
    clickhouse: {
      url: raw.CLICKHOUSE_URL,
      username: raw.CLICKHOUSE_USERNAME,
      password: raw.CLICKHOUSE_PASSWORD,
      database: raw.CLICKHOUSE_DATABASE,
    },
    kafka: {
      brokers: brokerList,
      topic: raw.KAFKA_TOPIC,
      groupId: raw.KAFKA_GROUP_ID,
      clientId: raw.KAFKA_CLIENT_ID,
      ssl: raw.KAFKA_SSL,
      saslMechanism: raw.KAFKA_SASL_MECHANISM,
      saslUsername: raw.KAFKA_SASL_USERNAME || undefined,
      saslPassword: raw.KAFKA_SASL_PASSWORD || undefined,
    },
    aws: {
      region: raw.AWS_REGION,
      s3Bucket: raw.AWS_S3_BUCKET,
      s3Endpoint: raw.S3_ENDPOINT || undefined,
      s3ForcePathStyle: raw.S3_FORCE_PATH_STYLE,
      accessKeyId: raw.AWS_ACCESS_KEY_ID || undefined,
      secretAccessKey: raw.AWS_SECRET_ACCESS_KEY || undefined,
      ecsClusterArn: raw.ECS_CLUSTER_ARN || undefined,
      ecsTaskDefinitionArn: raw.ECS_TASK_DEFINITION_ARN || undefined,
      ecsContainerName: raw.ECS_CONTAINER_NAME,
      ecsSubnets: raw.ECS_SUBNETS,
      ecsSecurityGroups: raw.ECS_SECURITY_GROUPS,
      ecsAssignPublicIp: raw.ECS_ASSIGN_PUBLIC_IP,
    },
  };
}
