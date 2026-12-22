import { useState } from "react";
import { displayHost, formatDurationSeconds, formatTimeAgo, shortId } from "../api";
import type { DeploymentRecord } from "../types";
import { DeployBar } from "./DeployBar";
import { CheckIcon, CopyIcon } from "./Icons";
import { StatusIndicator } from "./StatusIndicator";
import { WeeklyActivityPanel } from "./WeeklyActivityPanel";

interface OverviewViewProps {
  deployments: DeploymentRecord[];
  loading: boolean;
  submitting: boolean;
  feedbackText: string | null;
  errorText: string | null;
  showDeployBar?: boolean;
  heading?: string;
  onDeploy: (gitURL: string, slug?: string) => Promise<boolean>;
  onSelectDeployment: (deployment: DeploymentRecord) => void;
}

export function OverviewView({
  deployments,
  loading,
  submitting,
  feedbackText,
  errorText,
  showDeployBar = true,
  heading = "Recent deployments",
  onDeploy,
  onSelectDeployment,
}: OverviewViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = (event: React.MouseEvent, deployment: DeploymentRecord) => {
    event.stopPropagation();
    void navigator.clipboard?.writeText(deployment.url).catch(() => {});
    setCopiedId(deployment.deploymentId);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === deployment.deploymentId ? null : prev));
    }, 1200);
  };

  return (
    <div className="flex flex-col gap-gutter-xl">
      {showDeployBar ? (
        <DeployBar
          submitting={submitting}
          feedbackText={feedbackText}
          errorText={errorText}
          onDeploy={onDeploy}
        />
      ) : (
        <section className="flex items-baseline justify-between gap-gutter-md pb-gutter-md border-b border-hairline">
          <h1 className="font-headline text-display-md text-ink">Deployments</h1>
          <span className="font-mono text-mono-sm text-ink-muted tabular-nums">
            {deployments.length} total
          </span>
        </section>
      )}

      <div className="grid grid-cols-12 gap-gutter-xl items-start">
        <section
          className={`col-span-12 ${showDeployBar ? "lg:col-span-9" : "lg:col-span-12"} flex flex-col gap-gutter-md`}
        >
          <div className="flex items-center justify-between">
            <h2 className="font-label text-label-caps uppercase text-ink-muted">{heading}</h2>
            <span className="font-mono text-mono-sm text-ink-muted tabular-nums">
              {deployments.length} {deployments.length === 1 ? "deployment" : "deployments"}
            </span>
          </div>

          <div className="border-t border-hairline overflow-x-auto">
            {loading && deployments.length === 0 ? (
              <div className="py-gutter-xl font-mono text-mono-sm text-ink-muted">
                Loading deployments…
              </div>
            ) : deployments.length === 0 ? (
              <div className="py-gutter-xl border-b border-hairline">
                <p className="font-body text-body-md text-ink-muted">
                  No deployments yet. Paste a repo above.
                </p>
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-hairline font-label text-label-caps uppercase text-ink-muted">
                    <th className="py-gutter-sm pr-gutter-md font-semibold">Project</th>
                    <th className="py-gutter-sm pr-gutter-md font-semibold">URL</th>
                    <th className="py-gutter-sm pr-gutter-md font-semibold">Status</th>
                    <th className="py-gutter-sm pr-gutter-md font-semibold">Deployment</th>
                    <th className="py-gutter-sm pr-gutter-md font-semibold text-right">Duration</th>
                    <th className="py-gutter-sm font-semibold text-right">Time ago</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline text-body-md">
                  {deployments.map((dep, index) => {
                    const isFailed = dep.status === "FAIL";
                    const isLivePointer = dep.activeDeploymentId === dep.deploymentId;
                    const rowPadding = index % 2 === 0 ? "py-gutter-md" : "py-gutter-sm";
                    return (
                      <tr
                        key={dep.deploymentId}
                        onClick={() => onSelectDeployment(dep)}
                        className="hover:bg-surface-low transition-state cursor-pointer"
                      >
                        <td className={`${rowPadding} pr-gutter-md align-top`}>
                          <div className="font-title text-title-sm text-ink flex items-center gap-gutter-sm">
                            <span>{dep.slug}</span>
                            {isLivePointer ? (
                              <span className="font-mono text-mono-sm text-ink-muted font-normal">
                                · active
                              </span>
                            ) : null}
                          </div>
                          {isFailed ? (
                            <div className="font-mono text-mono-sm text-status-red-text mt-gutter-xs">
                              Build failed — click to inspect logs
                            </div>
                          ) : null}
                        </td>

                        <td className={`${rowPadding} pr-gutter-md align-top`}>
                          <div className="inline-flex items-center gap-gutter-xs font-mono text-mono-sm text-ink">
                            <a
                              href={dep.url}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="hover:underline"
                            >
                              {displayHost(dep.url)}
                            </a>
                            <button
                              type="button"
                              aria-label={`Copy URL for ${dep.slug}`}
                              onClick={(e) => handleCopy(e, dep)}
                              className="text-ink-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal-orange rounded-sm p-0.5"
                            >
                              {copiedId === dep.deploymentId ? <CheckIcon /> : <CopyIcon />}
                            </button>
                          </div>
                        </td>

                        <td className={`${rowPadding} pr-gutter-md align-top`}>
                          <StatusIndicator status={dep.status} />
                        </td>

                        <td
                          className={`${rowPadding} pr-gutter-md align-top font-mono text-mono-sm text-ink tabular-nums`}
                        >
                          {shortId(dep.deploymentId)}
                        </td>

                        <td
                          className={`${rowPadding} pr-gutter-md align-top font-mono text-mono-sm text-ink text-right tabular-nums whitespace-nowrap`}
                        >
                          {formatDurationSeconds(dep.createdAt, dep.updatedAt, dep.status)}
                        </td>

                        <td
                          className={`${rowPadding} align-top font-mono text-mono-sm text-ink-muted text-right tabular-nums whitespace-nowrap`}
                        >
                          {formatTimeAgo(dep.createdAt)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>

        {showDeployBar ? <WeeklyActivityPanel deployments={deployments} /> : null}
      </div>
    </div>
  );
}
