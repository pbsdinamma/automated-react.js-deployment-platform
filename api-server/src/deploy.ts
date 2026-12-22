import { spawn } from "node:child_process";
import { ECSClient, RunTaskCommand } from "@aws-sdk/client-ecs";
import { DeploymentStatus, type Project } from "@prisma/client";
import type { Server as SocketIOServer } from "socket.io";
import type { AppConfig } from "./config";
import { prisma } from "./prisma";
import { resolveNextStatus } from "./status";

export interface LaunchBuildResult {
  runner: "docker" | "ecs";
  ecsTaskArn?: string;
}

export class BuildDispatcher {
  private readonly ecsClient: ECSClient | null;

  constructor(
    private readonly config: AppConfig,
    private readonly io: SocketIOServer
  ) {
    if (config.buildRunner === "ecs") {
      this.ecsClient = new ECSClient({
        region: config.aws.region,
        ...(config.aws.accessKeyId && config.aws.secretAccessKey
          ? {
              credentials: {
                accessKeyId: config.aws.accessKeyId,
                secretAccessKey: config.aws.secretAccessKey,
              },
            }
          : {}),
      });
    } else {
      this.ecsClient = null;
    }
  }

  async dispatch(project: Project, deploymentId: string): Promise<LaunchBuildResult> {
    if (this.config.buildRunner === "docker") {
      return this.runLocalDockerBuild(project, deploymentId);
    }
    return this.runEcsTask(project, deploymentId);
  }

  private async markDeploymentFailedIfActive(deploymentId: string, reason: string): Promise<void> {
    try {
      const deployment = await prisma.deployment.findUnique({
        where: { id: deploymentId },
        select: { status: true },
      });
      if (!deployment) {
        return;
      }
      const next = resolveNextStatus(deployment.status, DeploymentStatus.FAIL);
      if (!next) {
        return;
      }
      await prisma.deployment.update({
        where: { id: deploymentId },
        data: { status: next },
      });
      this.io.to(`logs:${deploymentId}`).emit("message", {
        eventId: `system-${Date.now()}`,
        deploymentId,
        log: `Build failed: ${reason}`,
        timestamp: new Date().toISOString(),
      });
      this.io.to(`logs:${deploymentId}`).emit("status", {
        deploymentId,
        status: next,
      });
    } catch (err) {
      console.error(`[dispatcher] Failed to mark deployment ${deploymentId} as FAIL:`, err);
    }
  }

  /**
   * Local development runner (NODE_ENV=development): executes the build-server image
   * via the local Docker CLI instead of calling AWS ECS.
   */
  private runLocalDockerBuild(project: Project, deploymentId: string): LaunchBuildResult {
    const envPairs: Array<[string, string | undefined]> = [
      ["GIT_REPOSITORY_URL", project.gitURL],
      // Use project.slug as PROJECT_ID so S3 prefix __outputs/<slug>/ matches the proxy subdomain.
      ["PROJECT_ID", project.slug],
      ["DEPLOYMENT_ID", deploymentId],
      ["PROJECT_UUID", project.id],
      ["AWS_REGION", this.config.aws.region],
      ["AWS_S3_BUCKET", this.config.aws.s3Bucket],
      ["AWS_ACCESS_KEY_ID", this.config.aws.accessKeyId],
      ["AWS_SECRET_ACCESS_KEY", this.config.aws.secretAccessKey],
      ["S3_ENDPOINT", this.config.docker.s3Endpoint],
      ["S3_FORCE_PATH_STYLE", this.config.docker.s3ForcePathStyle ? "true" : "false"],
      ["KAFKA_BROKERS", this.config.docker.kafkaBrokers],
      ["KAFKA_TOPIC", this.config.kafka.topic],
      ["KAFKA_SSL", this.config.kafka.ssl ? "true" : "false"],
      ["KAFKA_SASL_MECHANISM", this.config.kafka.saslMechanism],
      ["KAFKA_SASL_USERNAME", this.config.kafka.saslUsername],
      ["KAFKA_SASL_PASSWORD", this.config.kafka.saslPassword],
    ];

    const dockerArgs = ["run", "--rm", "--name", `build-${deploymentId.slice(0, 8)}`];

    if (this.config.docker.network) {
      dockerArgs.push("--network", this.config.docker.network);
    }

    for (const [key, value] of envPairs) {
      if (value !== undefined && value !== "") {
        dockerArgs.push("-e", `${key}=${value}`);
      }
    }

    dockerArgs.push(this.config.docker.image);

    const shortId = deploymentId.slice(0, 8);
    console.log(
      `[dispatcher] Spawning local Docker build container for ${project.slug} (${shortId})`
    );

    const child = spawn("docker", dockerArgs, {
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
    });

    child.stdout.on("data", (chunk: Buffer) => {
      process.stdout.write(`[docker:${shortId}] ${chunk.toString()}`);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      process.stderr.write(`[docker:${shortId}] ${chunk.toString()}`);
    });
    child.on("error", (err) => {
      console.error(`[docker:${shortId}] Failed to spawn docker CLI:`, err.message);
      void this.markDeploymentFailedIfActive(
        deploymentId,
        `Failed to start local Docker build container: ${err.message}`
      );
    });
    child.on("close", (code) => {
      if (code !== 0) {
        console.error(`[docker:${shortId}] Build container exited with code ${code}`);
        void this.markDeploymentFailedIfActive(
          deploymentId,
          `Local Docker build container exited with code ${code}`
        );
      } else {
        console.log(`[docker:${shortId}] Build container finished cleanly.`);
      }
    });

    return { runner: "docker" };
  }

  private async runEcsTask(project: Project, deploymentId: string): Promise<LaunchBuildResult> {
    if (!this.ecsClient) {
      throw new Error("ECS client is not initialized");
    }

    const { ecsClusterArn, ecsTaskDefinitionArn, ecsSubnets, ecsSecurityGroups, ecsContainerName, ecsAssignPublicIp } =
      this.config.aws;

    if (!ecsClusterArn || !ecsTaskDefinitionArn || ecsSubnets.length === 0) {
      throw new Error(
        "ECS_CLUSTER_ARN, ECS_TASK_DEFINITION_ARN, and ECS_SUBNETS must be configured when BUILD_RUNNER=ecs"
      );
    }

    const command = new RunTaskCommand({
      cluster: ecsClusterArn,
      taskDefinition: ecsTaskDefinitionArn,
      launchType: "FARGATE",
      count: 1,
      networkConfiguration: {
        awsvpcConfiguration: {
          assignPublicIp: ecsAssignPublicIp,
          subnets: ecsSubnets,
          ...(ecsSecurityGroups.length > 0 ? { securityGroups: ecsSecurityGroups } : {}),
        },
      },
      overrides: {
        containerOverrides: [
          {
            name: ecsContainerName,
            environment: [
              { name: "GIT_REPOSITORY_URL", value: project.gitURL },
              // Use project.slug as PROJECT_ID so S3 prefix __outputs/<slug>/ matches the proxy subdomain.
              { name: "PROJECT_ID", value: project.slug },
              { name: "DEPLOYMENT_ID", value: deploymentId },
              { name: "PROJECT_UUID", value: project.id },
            ],
          },
        ],
      },
    });

    const response = await this.ecsClient.send(command);

    if (response.failures && response.failures.length > 0) {
      const details = response.failures.map((f) => `${f.arn ?? "unknown"}: ${f.reason ?? "unknown"}`).join("; ");
      throw new Error(`ECS RunTask failed: ${details}`);
    }

    const taskArn = response.tasks?.[0]?.taskArn;
    if (!taskArn) {
      throw new Error("ECS RunTask succeeded without returning a task ARN.");
    }

    return { runner: "ecs", ecsTaskArn: taskArn };
  }
}
