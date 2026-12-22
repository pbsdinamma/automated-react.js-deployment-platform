import type { BuildLogProducer, DeploymentStatusEvent } from "./kafka";

/**
 * Buffers arbitrary stream chunks and emits complete lines (handling both \n and \r\n).
 */
export class LineSplitter {
  private buffer = "";

  push(chunk: Buffer | string, onLine: (line: string) => void): void {
    this.buffer += chunk.toString();
    let newlineIndex = this.buffer.indexOf("\n");

    while (newlineIndex !== -1) {
      const rawLine = this.buffer.slice(0, newlineIndex).replace(/\r$/, "");
      this.buffer = this.buffer.slice(newlineIndex + 1);
      if (rawLine.length > 0) {
        onLine(rawLine);
      }
      newlineIndex = this.buffer.indexOf("\n");
    }
  }

  flush(onLine: (line: string) => void): void {
    const remaining = this.buffer.replace(/\r$/, "");
    this.buffer = "";
    if (remaining.length > 0) {
      onLine(remaining);
    }
  }
}

/**
 * Serializes log writes so lines arrive in Kafka in strict chronological order
 * and lets callers await flush() before exiting the process.
 */
export class DeploymentLogger {
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly deploymentId: string,
    private readonly producer: BuildLogProducer
  ) {}

  log(line: string, status?: DeploymentStatusEvent): void {
    const trimmed = line.replace(/\r$/, "");
    if (!trimmed) {
      return;
    }

    // Mirror to container stdout for CloudWatch / docker logs visibility.
    console.log(trimmed);

    const payload = status
      ? { deploymentId: this.deploymentId, log: trimmed, status }
      : { deploymentId: this.deploymentId, log: trimmed };

    this.queue = this.queue
      .then(() => this.producer.publish(payload))
      .catch((err) => {
        console.error("[logger] Failed to publish log line to Kafka:", err);
      });
  }

  async logAndFlush(line: string, status?: DeploymentStatusEvent): Promise<void> {
    this.log(line, status);
    await this.flush();
  }

  async flush(): Promise<void> {
    await this.queue;
  }
}
