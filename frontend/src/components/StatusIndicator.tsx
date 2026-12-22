import type { DeploymentStatus } from "../types";

export function statusDotClass(status: DeploymentStatus | null): string {
  switch (status) {
    case "READY":
      return "bg-status-green";
    case "IN_PROGRESS":
      return "bg-status-amber";
    case "FAIL":
      return "bg-status-red";
    case "QUEUED":
    default:
      return "bg-ink-muted";
  }
}

export function statusLabel(status: DeploymentStatus): string {
  switch (status) {
    case "READY":
      return "Ready";
    case "IN_PROGRESS":
      return "Building";
    case "FAIL":
      return "Failed";
    case "QUEUED":
      return "Queued";
  }
}

interface StatusIndicatorProps {
  status: DeploymentStatus;
}

/**
 * Shipyard Editorial status indicator: flat 6px/8px circular dot + plain text, never a colored pill.
 */
export function StatusIndicator({ status }: StatusIndicatorProps) {
  return (
    <span className="inline-flex items-center gap-gutter-xs font-body text-body-sm text-ink whitespace-nowrap">
      <span
        className={`w-2 h-2 rounded-full shrink-0 ${statusDotClass(status)} ${
          status === "IN_PROGRESS" ? "animate-pulse" : ""
        }`}
        aria-hidden="true"
      />
      <span>{statusLabel(status)}</span>
    </span>
  );
}
