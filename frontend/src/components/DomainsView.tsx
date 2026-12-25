import { useState } from "react";
import { displayHost, shortId } from "../api";
import type { ProjectSummary } from "../types";
import { CheckIcon, CopyIcon, ExternalLinkIcon, RefreshIcon } from "./Icons";
import { StatusIndicator } from "./StatusIndicator";

interface DomainsViewProps {
  projects: ProjectSummary[];
  redeployingProjectId: string | null;
  onRedeploy: (projectId: string) => Promise<void>;
  onSelectProject: (project: ProjectSummary) => void;
}

export function DomainsView({
  projects,
  redeployingProjectId,
  onRedeploy,
  onSelectProject,
}: DomainsViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = (project: ProjectSummary) => {
    void navigator.clipboard?.writeText(project.url).catch(() => {});
    setCopiedId(project.id);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === project.id ? null : prev));
    }, 1200);
  };

  return (
    <div className="flex flex-col gap-gutter-xl">
      <section className="flex items-baseline justify-between gap-gutter-md pb-gutter-md border-b border-hairline">
        <h1 className="font-headline text-display-md text-ink">Domains</h1>
        <span className="font-mono text-mono-sm text-ink-muted tabular-nums">
          {projects.length} {projects.length === 1 ? "subdomain" : "subdomains"}
        </span>
      </section>

      <div className="border-t border-hairline overflow-x-auto">
        {projects.length === 0 ? (
          <div className="py-gutter-xl border-b border-hairline font-body text-body-md text-ink-muted">
            No domains provisioned yet. Deploy a repository from Overview to assign a subdomain.
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-hairline font-label text-label-caps uppercase text-ink-muted">
                <th className="py-gutter-sm pr-gutter-md font-semibold">Project</th>
                <th className="py-gutter-sm pr-gutter-md font-semibold">Subdomain</th>
                <th className="py-gutter-sm pr-gutter-md font-semibold">Active Pointer</th>
                <th className="py-gutter-sm pr-gutter-md font-semibold">Status</th>
                <th className="py-gutter-sm font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {projects.map((project) => (
                <tr key={project.id} className="hover:bg-surface-low transition-state">
                  <td className="py-gutter-md pr-gutter-md">
                    <button
                      type="button"
                      onClick={() => onSelectProject(project)}
                      className="font-title text-title-sm text-ink hover:underline"
                    >
                      {project.slug}
                    </button>
                  </td>
                  <td className="py-gutter-md pr-gutter-md">
                    <div className="inline-flex items-center gap-gutter-xs font-mono text-mono-sm text-ink">
                      {project.activeDeploymentId ? (
                        <a
                          href={project.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-gutter-xs hover:underline"
                        >
                          <span>{displayHost(project.url)}</span>
                          <ExternalLinkIcon />
                        </a>
                      ) : (
                        <span className="text-ink-muted">{displayHost(project.url)}</span>
                      )}
                      <button
                        type="button"
                        aria-label={`Copy ${project.url}`}
                        onClick={() => handleCopy(project)}
                        className="text-ink-muted hover:text-ink p-0.5 rounded-sm"
                      >
                        {copiedId === project.id ? <CheckIcon /> : <CopyIcon />}
                      </button>
                    </div>
                  </td>
                  <td className="py-gutter-md pr-gutter-md font-mono text-mono-sm text-ink-muted tabular-nums">
                    {project.activeDeploymentId ? shortId(project.activeDeploymentId) : "—"}
                  </td>
                  <td className="py-gutter-md pr-gutter-md">
                    {project.latestStatus ? (
                      <StatusIndicator status={project.latestStatus} />
                    ) : (
                      <span className="font-body text-body-sm text-ink-muted">No builds</span>
                    )}
                  </td>
                  <td className="py-gutter-md text-right">
                    <button
                      type="button"
                      disabled={redeployingProjectId === project.id}
                      onClick={() => void onRedeploy(project.id)}
                      className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded border border-hairline font-label text-label-lg text-ink hover:bg-surface-container transition-state disabled:opacity-50"
                    >
                      <RefreshIcon />
                      <span>{redeployingProjectId === project.id ? "Queueing…" : "Redeploy"}</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
