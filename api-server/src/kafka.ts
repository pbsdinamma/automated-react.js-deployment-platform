import crypto from "node:crypto";
import type { DeploymentStatus } from "@prisma/client";
import { Kafka, logLevel, type Consumer, type SASLOptions } from "kafkajs";
import type { Server as SocketIOServer } from "socket.io";
import type { ClickHouseService, LogEventRow } from "./clickhouse";
import type { AppConfig } from "./config";
import { prisma } from "./prisma";
import { inferStatusFromLog, parseKafkaLogMessage, resolveNextStatus } from "./status";

function buildSaslConfig(config: AppConfig["kafka"]): SASLOptions | undefined {
  if (!config.saslMechanism) {
    return undefined;
  }
  if (!config.saslUsername || !config.saslPassword) {
    throw new Error(
      `KAFKA_SASL_USERNAME and KAFKA_SASL_PASSWORD are required when KAFKA_SASL_MECHANISM=${config.saslMechanism}`
    );
  }
  switch (config.saslMechanism) {
    case "plain":
      return {
        mechanism: "plain",
        username: config.saslUsername,
        password: config.saslPassword,
      };
    case "scram-sha-256":
      return {
        mechanism: "scram-sha-256",
        username: config.saslUsername,
        password: config.saslPassword,
      };
    case "scram-sha-512":
      return {
        mechanism: "scram-sha-512",
        username: config.saslUsername,
        password: config.saslPassword,
      };
  }
}

export class LogsKafkaConsumer {
  private readonly consumer: Consumer;
  private readonly topic: string;
  private running = false;

  constructor(
    config: AppConfig["kafka"],
    private readonly clickhouse: ClickHouseService,
    private readonly io: SocketIOServer
  ) {
    const kafka = new Kafka({
      clientId: config.clientId,
      brokers: config.brokers,
      ssl: config.ssl,
      sasl: buildSaslConfig(config),
      logLevel: logLevel.WARN,
      retry: {
        initialRetryTime: 500,
        retries: 10,
      },
    });

    this.topic = config.topic;
    this.consumer = kafka.consumer({
      groupId: config.groupId,
      sessionTimeout: 30_000,
      heartbeatInterval: 3_000,
    });
  }

  async start(): Promise<void> {
    await this.consumer.connect();
    await this.consumer.subscribe({
      topic: this.topic,
      fromBeginning: false,
    });

    this.running = true;
    await this.consumer.run({
      autoCommit: false,
      eachBatchAutoResolve: false,
      eachBatch: async ({
        batch,
        resolveOffset,
        heartbeat,
        commitOffsetsIfNecessary,
        isRunning,
        isStale,
      }) => {
        if (!isRunning() || isStale() || batch.messages.length === 0) {
          return;
        }

        const rowsToInsert: LogEventRow[] = [];
        const statusCandidates = new Map<string, DeploymentStatus>();
        const processedMessages: Array<{
          offset: string;
          eventId: string;
          deploymentId: string;
          log: string;
          timestamp: string;
        }> = [];
        const skippedOffsets: string[] = [];

        for (const message of batch.messages) {
          if (!message.value) {
            skippedOffsets.push(message.offset);
            continue;
          }

          const parsed = parseKafkaLogMessage(message.value.toString("utf8"));
          if (!parsed) {
            console.warn(
              `[kafka-consumer] Skipping malformed message at offset ${message.offset} on partition ${batch.partition}`
            );
            skippedOffsets.push(message.offset);
            continue;
          }

          const eventId = crypto.randomUUID();
          const msgEpochMs = Number(message.timestamp);
          const date = Number.isFinite(msgEpochMs) && msgEpochMs > 0 ? new Date(msgEpochMs) : new Date();
          const timestamp = date.toISOString().slice(0, 19).replace("T", " ");
          // Per-partition Kafka offset (+1 so legacy rows default to 0) preserves exact emission order within the same second.
          const seq = (BigInt(message.offset) + 1n).toString();

          rowsToInsert.push({
            event_id: eventId,
            deployment_id: parsed.deploymentId,
            log: parsed.log,
            timestamp,
            seq,
          });

          processedMessages.push({
            offset: message.offset,
            eventId,
            deploymentId: parsed.deploymentId,
            log: parsed.log,
            timestamp: date.toISOString(),
          });

          const inferred = inferStatusFromLog(parsed);
          const prev = statusCandidates.get(parsed.deploymentId);
          // Terminal READY/FAIL wins over IN_PROGRESS within the same batch.
          if (!prev || inferred === "READY" || inferred === "FAIL") {
            statusCandidates.set(parsed.deploymentId, inferred);
          }
        }

        // Persist the batch to ClickHouse before emitting and committing offsets.
        if (rowsToInsert.length > 0) {
          await this.clickhouse.insertLogEvents(rowsToInsert);
        }

        await heartbeat();

        // Update Deployment statuses in Postgres and notify rooms on transitions.
        for (const [deploymentId, candidateStatus] of statusCandidates.entries()) {
          try {
            const deployment = await prisma.deployment.findUnique({
              where: { id: deploymentId },
              select: { status: true, projectId: true },
            });
            if (!deployment) {
              continue;
            }

            const nextStatus = resolveNextStatus(deployment.status, candidateStatus);
            if (!nextStatus) {
              continue;
            }

            await prisma.deployment.update({
              where: { id: deploymentId },
              data: { status: nextStatus },
            });

            if (nextStatus === "READY") {
              await prisma.project.update({
                where: { id: deployment.projectId },
                data: { activeDeploymentId: deploymentId },
              });
            }

            this.io.to(`logs:${deploymentId}`).emit("status", {
              deploymentId,
              status: nextStatus,
            });
          } catch (err) {
            console.error(
              `[kafka-consumer] Failed to update status for deployment ${deploymentId}:`,
              err
            );
          }
        }

        for (const item of processedMessages) {
          this.io.to(`logs:${item.deploymentId}`).emit("message", {
            eventId: item.eventId,
            deploymentId: item.deploymentId,
            log: item.log,
            timestamp: item.timestamp,
          });
        }

        // Resolve both skipped and processed offsets and commit once per batch.
        const allOffsets = [
          ...skippedOffsets,
          ...processedMessages.map((item) => item.offset),
        ].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0));

        for (const offset of allOffsets) {
          resolveOffset(offset);
        }

        await commitOffsetsIfNecessary();
        await heartbeat();
      },
    });
  }

  async stop(): Promise<void> {
    if (!this.running) {
      return;
    }
    this.running = false;
    try {
      await this.consumer.stop();
    } catch (err) {
      console.error("[kafka-consumer] Error stopping consumer:", err);
    }
    try {
      await this.consumer.disconnect();
    } catch (err) {
      console.error("[kafka-consumer] Error disconnecting consumer:", err);
    }
  }
}
