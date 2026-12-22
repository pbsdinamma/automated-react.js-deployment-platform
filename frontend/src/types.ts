export type DeploymentStatus = "QUEUED" | "IN_PROGRESS" | "READY" | "FAIL";

export type NavTab = "overview" | "deployments" | "domains" | "settings";

export interface HealthInfo {
  status: string;
  runner: "docker" | "ecs";
  region?: string;
  proxyBaseDomain?: string;
  timestamp: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  gitURL: string;
  slug: string;
  activeDeploymentId: string | null;
  url: string;
  latestStatus: DeploymentStatus | null;
  latestDeploymentId: string | null;
  deploymentCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface DeploymentRecord {
  deploymentId: string;
  projectId: string;
  projectName?: string;
  slug: string;
  gitURL?: string;
  activeDeploymentId?: string | null;
  status: DeploymentStatus;
  url: string;
  ecsTaskArn?: string | null;
  region?: string;
  runner?: "docker" | "ecs";
  createdAt: string;
  updatedAt: string;
}

export interface LogEntry {
  eventId: string;
  deploymentId: string;
  log: string;
  timestamp: string;
}

export interface CreateProjectResponse {
  status: string;
  data: {
    project: {
      id: string;
      name: string;
      gitURL: string;
      slug: string;
      url: string;
    };
  };
}

export interface TriggerDeployResponse {
  status: "queued";
  deploymentId: string;
  url: string;
}

export interface RollbackResponse {
  status: "rolled_back";
  projectId: string;
  slug: string;
  deploymentId: string;
  url: string;
}
