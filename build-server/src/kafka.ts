import { Kafka, logLevel, Partitioners, type Producer, type SASLOptions } from "kafkajs";

export interface KafkaProducerConfig {
  brokers: string[];
  clientId: string;
  topic: string;
  ssl: boolean;
  saslMechanism?: "plain" | "scram-sha-256" | "scram-sha-512";
  saslUsername?: string;
  saslPassword?: string;
}

export type DeploymentStatusEvent = "IN_PROGRESS" | "READY" | "FAIL";

export interface LogPayload {
  deploymentId: string;
  log: string;
  status?: DeploymentStatusEvent;
}

function buildSaslConfig(config: KafkaProducerConfig): SASLOptions | undefined {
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

export class BuildLogProducer {
  private readonly producer: Producer;
  private readonly topic: string;
  private connected = false;

  constructor(config: KafkaProducerConfig) {
    const kafka = new Kafka({
      clientId: config.clientId,
      brokers: config.brokers,
      ssl: config.ssl,
      sasl: buildSaslConfig(config),
      logLevel: logLevel.WARN,
      retry: {
        initialRetryTime: 300,
        retries: 8,
      },
    });

    this.producer = kafka.producer({
      createPartitioner: Partitioners.DefaultPartitioner,
      allowAutoTopicCreation: true,
    });
    this.topic = config.topic;
  }

  async connect(maxAttempts = 5, baseDelayMs = 1000): Promise<void> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await this.producer.connect();
        this.connected = true;
        return;
      } catch (err) {
        lastError = err;
        console.error(
          `[kafka] Connection attempt ${attempt}/${maxAttempts} failed:`,
          err instanceof Error ? err.message : err
        );
        if (attempt < maxAttempts) {
          await new Promise((resolve) => setTimeout(resolve, baseDelayMs * attempt));
        }
      }
    }
    throw new Error(
      `Failed to connect Kafka producer after ${maxAttempts} attempts: ${
        lastError instanceof Error ? lastError.message : String(lastError)
      }`
    );
  }

  async publish(payload: LogPayload): Promise<void> {
    if (!this.connected) {
      return;
    }
    await this.producer.send({
      topic: this.topic,
      messages: [
        {
          key: payload.deploymentId,
          value: JSON.stringify(payload),
        },
      ],
    });
  }

  async disconnect(): Promise<void> {
    if (!this.connected) {
      return;
    }
    try {
      await this.producer.disconnect();
    } catch (err) {
      console.error("[kafka] Error while disconnecting producer:", err);
    } finally {
      this.connected = false;
    }
  }
}
