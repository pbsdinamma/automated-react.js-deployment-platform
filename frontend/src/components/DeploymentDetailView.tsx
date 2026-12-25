import { useEffect, useRef, useState } from "react";
import {
  derivePipelineStepIndex,
  displayHost,
  formatDurationSeconds,
  formatLogTimestamp,
  formatTimeAgo,
  PIPELINE_STEPS,
  shortId,
} from "../api";
import type { DeploymentRecord, LogEntry } from "../types";
import { CheckIcon, CopyIcon, ExternalLinkIcon, RefreshIcon } from "./Icons";
import { StatusIndicator } from "./StatusIndicator";

interface DeploymentDetailViewProps {
  deployment: DeploymentRecord;
  projectHistory: DeploymentRecord[];
  logs: LogEntry[];
  logsLoading: boolean;
  socketConnected: boolean;
  rollingBackId: string | null;
  redeploying: boolean;
  rollbackNotice: string | null;
  onRollback: (projectId: string, deploymentId: string) => Promise<void>;
  onRedeploy: (projectId: string) => Promise<void>;
  onSelectDeployment: (deployment: DeploymentRecord) => void;
}

function classifyLogTone(line: string): string {
  const lower = line.toLowerCase();
  if (line.trim() === "Done" || lower.includes("uploaded ") || lower.includes("updated latest pointer")) {
    return "text-status-green";
  }
  if (
    lower.includes("build failed") ||
    lower.includes("error:") ||
    lower.includes("err!") ||
    lower.includes("warn:") ||
    lower.includes("warning")
  ) {
    return "text-status-red-dark";
  }
  if (line.startsWith(">")) {
    return "text-terminal-text font-medium";
  }
  return "text-terminal-text";
}

export function DeploymentDetailView({
  deployment,
  projectHistory,
  logs,
  logsLoading,
  socketConnected,
  rollingBackId,
  redeploying,
  rollbackNotice,
  onRollback,
  onRedeploy,
  onSelectDeployment,
}: DeploymentDetailViewProps) {
  const [follow, setFollow] = useState(true);
  const [copiedLogs, setCopiedLogs] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (follow && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = scrollContainerRef.current.scrollHeight;
    }
  }, [logs, follow]);

  const activeStepIndex = derivePipelineStepIndex(deployment.status, logs);
  const isReady = deployment.status === "READY";
  const isFailed = deployment.status === "FAIL";
  const isActivePointer = deployment.activeDeploymentId === deployment.deploymentId;

  const durationText = formatDurationSeconds(
    deployment.createdAt,
    deployment.updatedAt,
    deployment.status
  );

  const statusSummary =
    deployment.status === "READY"
      ? `Build finished in ${durationText}`
      : deployment.status === "FAIL"
        ? `Build failed after ${durationText}`
        : deployment.status === "IN_PROGRESS"
          ? `Building · ${durationText} elapsed`
          : "Queued for build worker";

  const handleCopyLogs = () => {
    const text = logs
      .map(
        (entry, index) =>
          `${String(index + 1).padStart(2, "0")}  ${formatLogTimestamp(entry.timestamp)}  ${entry.log}`
      )
      .join("\n");
    void navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedLogs(true);
    window.setTimeout(() => setCopiedLogs(false), 1200);
  };

  const handleDownloadLogs = () => {
    const text = logs
      .map(
        (entry, index) =>
          `${String(index + 1).padStart(2, "0")}  ${formatLogTimestamp(entry.timestamp)}  ${entry.log}`
      )
      .join("\n");
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${deployment.slug}-${shortId(deployment.deploymentId)}.log`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyUrl = () => {
    void navigator.clipboard?.writeText(deployment.url).catch(() => {});
    setCopiedUrl(true);
    window.setTimeout(() => setCopiedUrl(false), 1200);
  };

  return (
    <div className="flex flex-col gap-gutter-lg">
      {/* Title Row */}
      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="flex flex-wrap items-baseline gap-gutter-md">
          <h1 className="font-headline text-display-md text-ink">{deployment.slug}</h1>
          <StatusIndicator status={deployment.status} />
          <span className="font-mono text-mono-sm text-ink-muted tabular-nums">{statusSummary}</span>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          <button
            type="button"
            disabled={redeploying}
            onClick={() => void onRedeploy(deployment.projectId)}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded border border-hairline font-label text-label-lg text-ink hover:bg-surface-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal-orange transition-state disabled:opacity-60"
          >
            <RefreshIcon />
            <span>{redeploying ? "Queueing…" : "Redeploy"}</span>
          </button>

          {isReady || isActivePointer ? (
            <div className="inline-flex items-center rounded border border-hairline overflow-hidden">
              <a
                href={deployment.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs font-label text-label-lg text-ink hover:bg-surface-low transition-state"
              >
                <span className="font-mono text-mono-sm">{displayHost(deployment.url)}</span>
                <ExternalLinkIcon />
              </a>
              <button
                type="button"
                aria-label="Copy deployment URL"
                onClick={handleCopyUrl}
                className="px-gutter-sm py-gutter-xs border-l border-hairline text-ink-muted hover:text-ink hover:bg-surface-low transition-state"
              >
                {copiedUrl ? <CheckIcon /> : <CopyIcon />}
              </button>
            </div>
          ) : (
            <span className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded border border-hairline font-mono text-mono-sm text-ink-muted">
              {displayHost(deployment.url)}
            </span>
          )}
        </div>
      </div>

      {/* Horizontal 6-Step Build Pipeline Tracker */}
      <section aria-label="Build pipeline" className="py-gutter-md border-y border-hairline overflow-x-auto">
        <ol className="flex items-center justify-between gap-gutter-sm min-w-[520px]">
          {PIPELINE_STEPS.map((step, index) => {
            const isComplete = isReady || index < activeStepIndex;
            const isCurrent = !isReady && index === activeStepIndex;
            const isErrorStep = isFailed && index === activeStepIndex;

            return (
              <li key={step} className="contents">
                <div className="flex items-center gap-gutter-xs shrink-0">
                  {isCurrent ? (
                    <span
                      className={`w-2 h-2 rounded-full ${
                        isErrorStep ? "bg-status-red" : "bg-signal-orange"
                      }`}
                      aria-hidden="true"
                    />
                  ) : null}
                  <span
                    className={`font-mono text-mono-sm ${
                      isErrorStep
                        ? "text-status-red-text font-medium"
                        : isCurrent
                          ? "text-signal-orange-text font-medium"
                          : isComplete
                            ? "text-ink"
                            : "text-ink-muted"
                    }`}
                  >
                    {step}
                  </span>
                </div>
                {index < PIPELINE_STEPS.length - 1 ? (
                  <div className="flex-1 h-px bg-hairline min-w-4" aria-hidden="true" />
                ) : null}
              </li>
            );
          })}
        </ol>
      </section>

      {/* Asymmetric 65% / 35% Split */}
      <div className="grid grid-cols-12 gap-gutter-xl items-start">
        {/* Left 8 cols: Dark #111111 Terminal Log Panel (no macOS window dots) */}
        <section className="col-span-12 lg:col-span-8 rounded border border-hairline dark:border-terminal-border bg-terminal-bg text-terminal-text overflow-hidden">
          <div className="px-gutter-md py-gutter-sm border-b border-terminal-border flex flex-wrap items-center justify-between gap-gutter-md sticky top-0 bg-terminal-bg z-10">
            <div className="flex items-center gap-gutter-sm font-mono text-mono-sm">
              <span className="text-terminal-muted">logs:{shortId(deployment.deploymentId)}</span>
              <span className="text-terminal-muted">·</span>
              <span className="inline-flex items-center gap-gutter-xs text-terminal-muted">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isReady
                      ? "bg-status-green"
                      : isFailed
                        ? "bg-status-red"
                        : socketConnected
                          ? "bg-status-green"
                          : "bg-status-amber"
                  }`}
                  aria-hidden="true"
                />
                {isReady
                  ? "completed"
                  : isFailed
                    ? "failed"
                    : socketConnected
                      ? "live"
                      : "reconnecting"}
              </span>
            </div>

            <div className="flex items-center gap-gutter-md font-label text-label-lg">
              <button
                type="button"
                aria-pressed={follow}
                onClick={() => setFollow((prev) => !prev)}
                className={`focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal-orange rounded-sm ${
                  follow
                    ? "text-terminal-text underline underline-offset-4"
                    : "text-terminal-muted hover:text-terminal-text"
                }`}
              >
                Follow
              </button>
              <button
                type="button"
                onClick={handleCopyLogs}
                disabled={logs.length === 0}
                className="text-terminal-muted hover:text-terminal-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal-orange rounded-sm disabled:opacity-40"
              >
                {copiedLogs ? "Copied" : "Copy"}
              </button>
              <button
                type="button"
                onClick={handleDownloadLogs}
                disabled={logs.length === 0}
                className="text-terminal-muted hover:text-terminal-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal-orange rounded-sm disabled:opacity-40"
              >
                Download
              </button>
            </div>
          </div>

          <div
            ref={scrollContainerRef}
            className="p-gutter-md font-mono text-mono-sm space-y-gutter-xs h-[520px] overflow-y-auto overflow-x-auto tabular-nums"
          >
            {logsLoading && logs.length === 0 ? (
              <div className="text-terminal-muted">Loading build logs from ClickHouse…</div>
            ) : logs.length === 0 ? (
              <div className="text-terminal-muted">
                Waiting for log output on room logs:{deployment.deploymentId}…
              </div>
            ) : (
              logs.map((entry, idx) => (
                <div key={`${entry.eventId}-${idx}`} className="flex gap-gutter-md leading-5">
                  <span className="w-7 text-right text-terminal-muted select-none shrink-0">
                    {String(idx + 1).padStart(2, "0")}
                  </span>
                  <span className="text-terminal-muted shrink-0 select-none">
                    {formatLogTimestamp(entry.timestamp)}
                  </span>
                  <span className={`whitespace-pre ${classifyLogTone(entry.log)}`}>
                    {entry.log}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Right 4 cols: Metadata Key-Value List + Version History Timeline */}
        <aside className="col-span-12 lg:col-span-4 flex flex-col gap-gutter-xl">
          <section className="flex flex-col gap-gutter-sm">
            <h2 className="font-label text-label-caps uppercase text-ink-muted">Metadata</h2>
            <dl className="divide-y divide-hairline border-y border-hairline">
              <div className="py-gutter-sm flex items-center justify-between gap-gutter-md">
                <dt className="font-body text-body-sm text-ink-muted">Deployment ID</dt>
                <dd
                  className="font-mono text-mono-sm text-ink tabular-nums truncate"
                  title={deployment.deploymentId}
                >
                  {shortId(deployment.deploymentId)}
                </dd>
              </div>
              <div className="py-gutter-sm flex items-center justify-between gap-gutter-md">
                <dt className="font-body text-body-sm text-ink-muted">Region</dt>
                <dd className="font-mono text-mono-sm text-ink">{deployment.region ?? "—"}</dd>
              </div>
              <div className="py-gutter-sm flex items-center justify-between gap-gutter-md">
                <dt className="font-body text-body-sm text-ink-muted">Runner</dt>
                <dd className="font-mono text-mono-sm text-ink uppercase">
                  {deployment.runner ?? "—"}
                </dd>
              </div>
              <div className="py-gutter-sm flex items-center justify-between gap-gutter-md">
                <dt className="font-body text-body-sm text-ink-muted">Duration</dt>
                <dd className="font-mono text-mono-sm text-ink tabular-nums">{durationText}</dd>
              </div>
              <div className="py-gutter-sm flex items-center justify-between gap-gutter-md">
                <dt className="font-body text-body-sm text-ink-muted shrink-0">Repository</dt>
                <dd className="font-mono text-mono-sm text-ink truncate" title={deployment.gitURL}>
                  {deployment.gitURL ? deployment.gitURL.replace(/^https?:\/\//, "") : "—"}
                </dd>
              </div>
              {deployment.ecsTaskArn ? (
                <div className="py-gutter-sm flex items-center justify-between gap-gutter-md">
                  <dt className="font-body text-body-sm text-ink-muted shrink-0">ECS Task</dt>
                  <dd
                    className="font-mono text-mono-sm text-ink truncate"
                    title={deployment.ecsTaskArn}
                  >
                    {deployment.ecsTaskArn.split("/").pop()}
                  </dd>
                </div>
              ) : null}
            </dl>
          </section>

          <section className="flex flex-col gap-gutter-sm">
            <div className="flex items-center justify-between gap-gutter-sm">
              <h2 className="font-label text-label-caps uppercase text-ink-muted">
                Version history
              </h2>
              {rollbackNotice ? (
                <span className="font-mono text-mono-sm text-status-green">{rollbackNotice}</span>
              ) : null}
            </div>

            {projectHistory.length === 0 ? (
              <p className="font-body text-body-sm text-ink-muted">No versions recorded yet.</p>
            ) : (
              <ol className="border-l border-hairline pl-gutter-md flex flex-col gap-gutter-md">
                {projectHistory.map((item) => {
                  const isActive = item.activeDeploymentId === item.deploymentId;
                  const isCurrentView = item.deploymentId === deployment.deploymentId;
                  const canRollback = item.status === "READY" && !isActive;

                  return (
                    <li
                      key={item.deploymentId}
                      className="flex items-center justify-between gap-gutter-sm"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectDeployment(item)}
                        className="text-left min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal-orange rounded-sm"
                      >
                        <div
                          className={`font-mono text-mono-sm truncate ${
                            isCurrentView ? "text-ink font-medium" : "text-ink"
                          }`}
                        >
                          {shortId(item.deploymentId)}
                          {isActive ? " · Live" : ""}
                        </div>
                        <div className="font-body text-body-sm text-ink-muted">
                          {formatTimeAgo(item.createdAt)} · {item.status.toLowerCase()}
                        </div>
                      </button>

                      {canRollback ? (
                        <button
                          type="button"
                          disabled={rollingBackId === item.deploymentId}
                          onClick={() => void onRollback(item.projectId, item.deploymentId)}
                          className="font-label text-label-lg text-ink-muted hover:text-ink underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal-orange rounded-sm shrink-0 disabled:opacity-50"
                        >
                          {rollingBackId === item.deploymentId ? "Switching…" : "Rollback"}
                        </button>
                      ) : isActive ? (
                        <span className="font-mono text-mono-sm text-status-green shrink-0">
                          Active
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
