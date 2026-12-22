import { DeploymentStatus } from "@prisma/client";
import { z } from "zod";

const incomingLogSchema = z.object({
  deploymentId: z.string().min(1),
  log: z.string(),
  status: z.enum(["IN_PROGRESS", "READY", "FAIL"]).optional(),
});

export type IncomingLogEvent = z.infer<typeof incomingLogSchema>;

export function parseKafkaLogMessage(rawValue: string): IncomingLogEvent | null {
  try {
    const parsedJson = JSON.parse(rawValue);
    const result = incomingLogSchema.safeParse(parsedJson);
    if (!result.success) {
      return null;
    }
    return result.data;
  } catch {
    return null;
  }
}

export function inferStatusFromLog(event: IncomingLogEvent): DeploymentStatus {
  if (event.status === "READY") {
    return DeploymentStatus.READY;
  }
  if (event.status === "FAIL") {
    return DeploymentStatus.FAIL;
  }
  if (event.status === "IN_PROGRESS") {
    return DeploymentStatus.IN_PROGRESS;
  }

  const trimmed = event.log.trim();
  if (trimmed === "Done") {
    return DeploymentStatus.READY;
  }
  if (trimmed.startsWith("Build failed:")) {
    return DeploymentStatus.FAIL;
  }
  return DeploymentStatus.IN_PROGRESS;
}

const STATUS_RANK: Record<DeploymentStatus, number> = {
  QUEUED: 0,
  IN_PROGRESS: 1,
  READY: 2,
  FAIL: 2,
};

/**
 * Only allows forward lifecycle transitions so delayed IN_PROGRESS log lines
 * never overwrite a terminal READY or FAIL state.
 */
export function resolveNextStatus(
  current: DeploymentStatus,
  candidate: DeploymentStatus
): DeploymentStatus | null {
  if (current === candidate) {
    return null;
  }
  if (STATUS_RANK[current] >= 2) {
    return null;
  }
  if (STATUS_RANK[candidate] > STATUS_RANK[current]) {
    return candidate;
  }
  return null;
}
