import type {
  CreateProjectResponse,
  DeploymentRecord,
  DeploymentStatus,
  HealthInfo,
  LogEntry,
  ProjectSummary,
  RollbackResponse,
  TriggerDeployResponse,
} from "./types";

export const API_URL = (import.meta.env.VITE_API_URL || "http://localhost:9000").replace(/\/+$/, "");
export const SOCKET_URL = (import.meta.env.VITE_SOCKET_URL || API_URL).replace(/\/+$/, "");

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: HeadersInit = {
    ...(init?.body ? { "Content-Type": "application/json" } : {}),
    ...init?.headers,
  };
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers,
  });

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const data = (await response.json()) as { error?: string; details?: Record<string, string[]> };
      if (data.error) {
        const detail = data.details ? Object.values(data.details).flat()[0] : undefined;
        message = detail ? `${data.error}: ${detail}` : data.error;
      }
    } catch {
      // Ignore non-JSON error responses.
    }
    throw new Error(message);
  }

  return (await response.json()) as T;
}

export function fetchHealth(): Promise<HealthInfo> {
  return requestJson<HealthInfo>("/health");
}

export async function fetchProjects(): Promise<ProjectSummary[]> {
  const data = await requestJson<{ projects: ProjectSummary[] }>("/projects");
  return data.projects;
}

export async function fetchDeployments(params?: {
  projectId?: string;
  limit?: number;
}): Promise<DeploymentRecord[]> {
  const search = new URLSearchParams();
  if (params?.projectId) search.set("projectId", params.projectId);
  if (params?.limit) search.set("limit", String(params.limit));
  const qs = search.toString();
  const data = await requestJson<{ deployments: DeploymentRecord[] }>(`/deployments${qs ? `?${qs}` : ""}`);
  return data.deployments;
}

export function fetchDeployment(deploymentId: string): Promise<DeploymentRecord> {
  return requestJson<DeploymentRecord>(`/deployments/${encodeURIComponent(deploymentId)}`);
}

export async function fetchLogs(deploymentId: string): Promise<LogEntry[]> {
  const data = await requestJson<{
    deploymentId: string;
    logs: Array<{ event_id: string; deployment_id: string; log: string; timestamp: string }>;
  }>(`/logs/${encodeURIComponent(deploymentId)}`);

  return data.logs.map((row) => ({
    eventId: row.event_id,
    deploymentId: row.deployment_id,
    log: row.log,
    timestamp: row.timestamp,
  }));
}

export function createProject(gitURL: string, slug?: string): Promise<CreateProjectResponse> {
  const payload = slug ? { gitURL, slug } : { gitURL };
  return requestJson<CreateProjectResponse>("/project", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function triggerDeploy(projectId: string): Promise<TriggerDeployResponse> {
  return requestJson<TriggerDeployResponse>("/deploy", {
    method: "POST",
    body: JSON.stringify({ projectId }),
  });
}

export function rollbackProject(projectId: string, deploymentId: string): Promise<RollbackResponse> {
  return requestJson<RollbackResponse>(`/projects/${encodeURIComponent(projectId)}/rollback`, {
    method: "POST",
    body: JSON.stringify({ deploymentId }),
  });
}

export function normalizeGitUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

export function displayHost(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.host;
  } catch {
    return url.replace(/^https?:\/\//, "");
  }
}

export function shortId(id: string): string {
  return `dep_${id.replace(/-/g, "").slice(0, 7)}`;
}

export function formatDurationSeconds(startIso: string, endIso: string, status: DeploymentStatus): string {
  const start = new Date(startIso).getTime();
  const end =
    status === "READY" || status === "FAIL" ? new Date(endIso).getTime() : Date.now();
  const totalSeconds = Math.max(0, Math.round((end - start) / 1000));
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${seconds}s`;
}

export function formatTimeAgo(iso: string): string {
  const diffSec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export function formatLogTimestamp(raw: string): string {
  // Supports both ClickHouse "YYYY-MM-DD HH:MM:SS" and ISO timestamps.
  const normalized = raw.includes("T") ? raw : `${raw.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) {
    return raw.slice(11, 19) || "--:--:--";
  }
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  const ms = String(date.getMilliseconds()).padStart(3, "0");
  return `${hh}:${mm}:${ss}.${ms}`;
}

export const PIPELINE_STEPS = ["Queued", "Clone", "Install", "Build", "Upload", "Live"] as const;

export function derivePipelineStepIndex(status: DeploymentStatus, logs: LogEntry[]): number {
  if (status === "READY") return 5;
  if (status === "QUEUED" && logs.length === 0) return 0;

  let highest = status === "IN_PROGRESS" ? 1 : 0;
  for (const entry of logs) {
    const line = entry.log;
    if (line.includes("[clone]") || line.includes("Cloning")) {
      highest = Math.max(highest, 1);
    }
    if (line.includes("[install]") || line.includes("npm install")) {
      highest = Math.max(highest, 2);
    }
    if (line.includes("[build]") || line.includes("npm run build") || line.includes("Detected build output")) {
      highest = Math.max(highest, 3);
    }
    if (
      line.includes("Starting upload") ||
      line.includes("Uploading ") ||
      line.includes("Uploaded ") ||
      line.includes("Updated latest pointer")
    ) {
      highest = Math.max(highest, 4);
    }
    if (line.trim() === "Done") {
      highest = 5;
    }
  }
  return highest;
}
