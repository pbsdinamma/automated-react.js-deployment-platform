import { createClient, type ClickHouseClient } from "@clickhouse/client";
import type { AppConfig } from "./config";

export interface LogEventRow {
  event_id: string;
  deployment_id: string;
  log: string;
  timestamp: string;
  seq?: string;
}

export function toClickHouseDateTime(date: Date): string {
  // Format as UTC "YYYY-MM-DD HH:MM:SS" for ClickHouse DateTime column
  return date.toISOString().slice(0, 19).replace("T", " ");
}

export class ClickHouseService {
  private readonly client: ClickHouseClient;

  constructor(config: AppConfig["clickhouse"]) {
    this.client = createClient({
      url: config.url,
      username: config.username,
      password: config.password,
      database: config.database,
      request_timeout: 15_000,
    });
  }

  async ensureSchema(): Promise<void> {
    await this.client.command({
      query: `
        CREATE TABLE IF NOT EXISTS log_events
        (
            event_id      UUID,
            deployment_id String,
            log           String,
            timestamp     DateTime DEFAULT now(),
            seq           UInt64 DEFAULT 0
        )
        ENGINE = MergeTree()
        ORDER BY (deployment_id, timestamp, seq, event_id)
      `,
    });

    // Upgrade existing deployments seamlessly without dropping historical logs.
    await this.client.command({
      query: `ALTER TABLE log_events ADD COLUMN IF NOT EXISTS seq UInt64 DEFAULT 0`,
    });
  }

  async insertLogEvents(rows: LogEventRow[]): Promise<void> {
    if (rows.length === 0) {
      return;
    }
    await this.client.insert({
      table: "log_events",
      values: rows,
      format: "JSONEachRow",
    });
  }

  async getLogsByDeploymentId(deploymentId: string): Promise<LogEventRow[]> {
    const resultSet = await this.client.query({
      query: `
        SELECT event_id, deployment_id, log, timestamp
        FROM log_events
        WHERE deployment_id = {deploymentId:String}
        ORDER BY timestamp ASC, seq ASC, event_id ASC
      `,
      query_params: { deploymentId },
      format: "JSONEachRow",
    });

    return resultSet.json<LogEventRow>();
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}
