import http from "node:http";
import { DeploymentStatus, Prisma } from "@prisma/client";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { Server as SocketIOServer } from "socket.io";
import { ClickHouseService } from "./clickhouse";
import { loadConfig } from "./config";
import { BuildDispatcher } from "./deploy";
import { LogsKafkaConsumer } from "./kafka";
import { prisma } from "./prisma";
import { S3PointerService } from "./s3";
import { deriveProjectNameFromGitUrl, generateRandomSlug } from "./slug";
import {
  createProjectSchema,
  deploymentIdParamSchema,
  deploySchema,
  projectIdParamSchema,
  rollbackSchema,
} from "./validation";

const LOG_ROOM_PREFIX = "logs:";

function buildProjectUrl(protocol: string, baseDomain: string, slug: string): string {
  return `${protocol}://${slug}.${baseDomain}`;
}

async function startKafkaWithRetry(
  consumer: LogsKafkaConsumer,
  isShuttingDown: () => boolean
): Promise<void> {
  let attempt = 0;
  while (!isShuttingDown()) {
    attempt += 1;
    try {
      await consumer.start();
      console.log("[kafka-consumer] Subscribed and consuming container-logs.");
      return;
    } catch (err) {
      const delayMs = Math.min(15_000, 1500 * attempt);
      console.error(
        `[kafka-consumer] Startup attempt ${attempt} failed (${
          err instanceof Error ? err.message : String(err)
        }). Retrying in ${delayMs}ms...`
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  let shuttingDown = false;

  const app = express();
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: "1mb" }));

  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: config.corsOrigin,
      methods: ["GET", "POST"],
    },
  });

  const clickhouse = new ClickHouseService(config.clickhouse);
  const dispatcher = new BuildDispatcher(config, io);
  const kafkaConsumer = new LogsKafkaConsumer(config.kafka, clickhouse, io);
  const s3Pointer = new S3PointerService(config.aws);

  io.on("connection", (socket) => {
    socket.on("subscribe", (channel: unknown) => {
      if (typeof channel !== "string") {
        return;
      }
      const trimmed = channel.trim();
      if (!trimmed.startsWith(LOG_ROOM_PREFIX) || trimmed.length <= LOG_ROOM_PREFIX.length) {
        socket.emit("error_message", { message: "Invalid channel. Expected logs:<deploymentId>" });
        return;
      }
      void socket.join(trimmed);
      socket.emit("subscribed", { channel: trimmed });
    });

    socket.on("unsubscribe", (channel: unknown) => {
      if (typeof channel === "string" && channel.startsWith(LOG_ROOM_PREFIX)) {
        void socket.leave(channel);
      }
    });
  });

  app.get("/health", (_req: Request, res: Response) => {
    res.json({
      status: "ok",
      runner: config.buildRunner,
      region: config.aws.region,
      proxyBaseDomain: config.proxyBaseDomain,
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/projects", async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const projects = await prisma.project.findMany({
        orderBy: { updatedAt: "desc" },
        include: {
          deployments: {
            orderBy: { createdAt: "desc" },
            take: 1,
          },
          _count: {
            select: { deployments: true },
          },
        },
      });

      res.json({
        projects: projects.map((project) => ({
          id: project.id,
          name: project.name,
          gitURL: project.gitURL,
          slug: project.slug,
          activeDeploymentId: project.activeDeploymentId,
          url: buildProjectUrl(config.proxyProtocol, config.proxyBaseDomain, project.slug),
          latestStatus: project.deployments[0]?.status ?? null,
          latestDeploymentId: project.deployments[0]?.id ?? null,
          deploymentCount: project._count.deployments,
          createdAt: project.createdAt,
          updatedAt: project.updatedAt,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  app.get("/deployments", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const projectIdQuery = typeof req.query.projectId === "string" ? req.query.projectId.trim() : undefined;
      if (projectIdQuery) {
        const check = projectIdParamSchema.safeParse({ projectId: projectIdQuery });
        if (!check.success) {
          res.status(400).json({ error: "Invalid projectId query parameter" });
          return;
        }
      }

      const rawLimit = typeof req.query.limit === "string" ? Number.parseInt(req.query.limit, 10) : 50;
      const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 50;

      const deployments = await prisma.deployment.findMany({
        where: projectIdQuery ? { projectId: projectIdQuery } : undefined,
        orderBy: { createdAt: "desc" },
        take: limit,
        include: { project: true },
      });

      res.json({
        deployments: deployments.map((deployment) => ({
          deploymentId: deployment.id,
          projectId: deployment.projectId,
          projectName: deployment.project.name,
          slug: deployment.project.slug,
          gitURL: deployment.project.gitURL,
          activeDeploymentId: deployment.project.activeDeploymentId,
          status: deployment.status,
          url: buildProjectUrl(config.proxyProtocol, config.proxyBaseDomain, deployment.project.slug),
          ecsTaskArn: deployment.ecsTaskArn,
          createdAt: deployment.createdAt,
          updatedAt: deployment.updatedAt,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post("/projects/:projectId/rollback", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const paramsCheck = projectIdParamSchema.safeParse(req.params);
      if (!paramsCheck.success) {
        res.status(400).json({ error: "Invalid projectId" });
        return;
      }

      const bodyCheck = rollbackSchema.safeParse(req.body);
      if (!bodyCheck.success) {
        res.status(400).json({
          error: "Validation failed",
          details: bodyCheck.error.flatten().fieldErrors,
        });
        return;
      }

      const project = await prisma.project.findUnique({ where: { id: paramsCheck.data.projectId } });
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }

      const targetDeployment = await prisma.deployment.findFirst({
        where: {
          id: bodyCheck.data.deploymentId,
          projectId: project.id,
        },
      });
      if (!targetDeployment) {
        res.status(404).json({ error: "Deployment not found for this project" });
        return;
      }
      if (targetDeployment.status !== DeploymentStatus.READY) {
        res.status(409).json({
          error: "Only READY deployments can be promoted via rollback",
        });
        return;
      }

      await s3Pointer.setLatestDeployment(project.slug, targetDeployment.id);
      await prisma.project.update({
        where: { id: project.id },
        data: { activeDeploymentId: targetDeployment.id },
      });

      res.json({
        status: "rolled_back",
        projectId: project.id,
        slug: project.slug,
        deploymentId: targetDeployment.id,
        url: buildProjectUrl(config.proxyProtocol, config.proxyBaseDomain, project.slug),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post("/project", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = createProjectSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: "Validation failed",
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const { gitURL, slug: requestedSlug } = parsed.data;
      const name = deriveProjectNameFromGitUrl(gitURL);

      let project = null;
      const maxAttempts = requestedSlug ? 1 : 5;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const slug = requestedSlug ?? generateRandomSlug();
        try {
          project = await prisma.project.create({
            data: { name, gitURL, slug },
          });
          break;
        } catch (err) {
          const isUniqueViolation =
            err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
          if (!isUniqueViolation) {
            throw err;
          }
          if (requestedSlug) {
            res.status(409).json({
              error: `Slug "${requestedSlug}" is already in use`,
            });
            return;
          }
        }
      }

      if (!project) {
        res.status(500).json({ error: "Failed to allocate a unique slug" });
        return;
      }

      res.status(201).json({
        status: "success",
        data: {
          project: {
            ...project,
            url: buildProjectUrl(config.proxyProtocol, config.proxyBaseDomain, project.slug),
          },
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.post("/deploy", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = deploySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: "Validation failed",
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const { projectId } = parsed.data;
      const project = await prisma.project.findUnique({ where: { id: projectId } });
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }

      const deployment = await prisma.deployment.create({
        data: {
          projectId: project.id,
          status: DeploymentStatus.QUEUED,
        },
      });

      try {
        const launch = await dispatcher.dispatch(project, deployment.id);
        if (launch.ecsTaskArn) {
          await prisma.deployment.update({
            where: { id: deployment.id },
            data: { ecsTaskArn: launch.ecsTaskArn },
          });
        }
      } catch (dispatchErr) {
        await prisma.deployment.update({
          where: { id: deployment.id },
          data: { status: DeploymentStatus.FAIL },
        });
        throw dispatchErr;
      }

      const url = buildProjectUrl(config.proxyProtocol, config.proxyBaseDomain, project.slug);
      res.status(202).json({
        status: "queued",
        deploymentId: deployment.id,
        url,
      });
    } catch (err) {
      next(err);
    }
  });

  app.get("/deployments/:deploymentId", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = deploymentIdParamSchema.safeParse(req.params);
      if (!parsed.success) {
        res.status(400).json({
          error: "Invalid deploymentId",
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const deployment = await prisma.deployment.findUnique({
        where: { id: parsed.data.deploymentId },
        include: { project: true },
      });

      if (!deployment) {
        res.status(404).json({ error: "Deployment not found" });
        return;
      }

      res.json({
        deploymentId: deployment.id,
        projectId: deployment.projectId,
        projectName: deployment.project.name,
        slug: deployment.project.slug,
        gitURL: deployment.project.gitURL,
        activeDeploymentId: deployment.project.activeDeploymentId,
        status: deployment.status,
        url: buildProjectUrl(config.proxyProtocol, config.proxyBaseDomain, deployment.project.slug),
        ecsTaskArn: deployment.ecsTaskArn,
        region: config.aws.region,
        runner: config.buildRunner,
        createdAt: deployment.createdAt,
        updatedAt: deployment.updatedAt,
      });
    } catch (err) {
      next(err);
    }
  });

  app.get("/logs/:deploymentId", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = deploymentIdParamSchema.safeParse(req.params);
      if (!parsed.success) {
        res.status(400).json({
          error: "Invalid deploymentId",
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const logs = await clickhouse.getLogsByDeploymentId(parsed.data.deploymentId);
      res.json({
        deploymentId: parsed.data.deploymentId,
        logs,
      });
    } catch (err) {
      next(err);
    }
  });

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: "Route not found" });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error("[api-server] Unhandled error:", err);
    const message = err instanceof Error ? err.message : "Internal server error";
    res.status(500).json({
      error: config.nodeEnv === "production" ? "Internal server error" : message,
    });
  });

  try {
    await clickhouse.ensureSchema();
    console.log("[clickhouse] Table log_events verified.");
  } catch (err) {
    console.error(
      "[clickhouse] Could not verify log_events schema on startup (will retry on demand):",
      err instanceof Error ? err.message : err
    );
  }

  await new Promise<void>((resolve) => {
    httpServer.listen(config.port, () => {
      console.log(
        `[api-server] Listening on http://localhost:${config.port} (runner=${config.buildRunner})`
      );
      resolve();
    });
  });

  void startKafkaWithRetry(kafkaConsumer, () => shuttingDown);

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`[api-server] Received ${signal}, starting graceful shutdown...`);

    const forceExitTimer = setTimeout(() => {
      console.error("[api-server] Graceful shutdown timed out; forcing exit.");
      process.exit(1);
    }, 10_000);
    forceExitTimer.unref();

    try {
      await kafkaConsumer.stop();
      await new Promise<void>((resolve) => io.close(() => resolve()));
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      await clickhouse.close();
      await prisma.$disconnect();
      clearTimeout(forceExitTimer);
      console.log("[api-server] Shutdown complete.");
      process.exit(0);
    } catch (err) {
      console.error("[api-server] Error during shutdown:", err);
      clearTimeout(forceExitTimer);
      process.exit(1);
    }
  };

  process.once("SIGINT", (sig) => void shutdown(sig));
  process.once("SIGTERM", (sig) => void shutdown(sig));
}

bootstrap().catch((err) => {
  console.error("[api-server] Fatal startup error:", err);
  process.exit(1);
});
