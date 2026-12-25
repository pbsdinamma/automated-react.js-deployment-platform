import { useEffect, useMemo, useRef, useState } from "react";
import type { DeploymentRecord, NavTab, ProjectSummary } from "../types";
import { shortId } from "../api";
import { StatusIndicator } from "./StatusIndicator";

interface CommandPaletteProps {
  open: boolean;
  projects: ProjectSummary[];
  deployments: DeploymentRecord[];
  theme: "light" | "dark";
  onClose: () => void;
  onNavigate: (tab: NavTab) => void;
  onSelectDeployment: (deployment: DeploymentRecord) => void;
  onSelectProject: (project: ProjectSummary) => void;
  onToggleTheme: () => void;
}

export function CommandPalette({
  open,
  projects,
  deployments,
  theme,
  onClose,
  onNavigate,
  onSelectDeployment,
  onSelectProject,
  onToggleTheme,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const normalized = query.trim().toLowerCase();

  const matchingProjects = useMemo(
    () =>
      projects.filter(
        (p) =>
          !normalized ||
          p.slug.toLowerCase().includes(normalized) ||
          p.gitURL.toLowerCase().includes(normalized)
      ),
    [projects, normalized]
  );

  const matchingDeployments = useMemo(
    () =>
      deployments
        .filter(
          (d) =>
            !normalized ||
            d.slug.toLowerCase().includes(normalized) ||
            d.deploymentId.toLowerCase().includes(normalized)
        )
        .slice(0, 6),
    [deployments, normalized]
  );

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[14vh] px-gutter-md bg-black/45"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Quick search"
    >
      <div
        className="w-full max-w-lg rounded border border-hairline bg-canvas overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b border-hairline flex items-center px-gutter-md">
          <input
            ref={inputRef}
            id="command-palette-search"
            name="search"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to project, deployment, or command…"
            className="w-full py-gutter-md bg-transparent border-0 font-mono text-mono-md text-ink placeholder:text-ink-muted focus:ring-0 focus:outline-none"
          />
          <kbd className="px-1.5 py-0.5 rounded-sm bg-surface-low border border-hairline font-mono text-mono-sm text-ink-muted">
            Esc
          </kbd>
        </div>

        <div className="max-h-[26rem] overflow-y-auto divide-y divide-hairline">
          <div className="p-gutter-sm">
            <div className="px-gutter-sm py-gutter-xs font-label text-label-caps uppercase text-ink-muted">
              Navigation
            </div>
            {(["overview", "deployments", "domains", "settings"] as NavTab[]).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  onNavigate(tab);
                  onClose();
                }}
                className="w-full text-left px-gutter-sm py-gutter-xs rounded font-body text-body-md text-ink hover:bg-surface-low transition-state capitalize"
              >
                Go to {tab}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                onToggleTheme();
                onClose();
              }}
              className="w-full text-left px-gutter-sm py-gutter-xs rounded font-body text-body-md text-ink hover:bg-surface-low transition-state"
            >
              Switch to {theme === "dark" ? "Light" : "Dark"} mode
            </button>
          </div>

          {matchingProjects.length > 0 ? (
            <div className="p-gutter-sm">
              <div className="px-gutter-sm py-gutter-xs font-label text-label-caps uppercase text-ink-muted">
                Projects
              </div>
              {matchingProjects.map((project) => (
                <button
                  key={project.id}
                  type="button"
                  onClick={() => {
                    onSelectProject(project);
                    onClose();
                  }}
                  className="w-full flex items-center justify-between px-gutter-sm py-gutter-xs rounded hover:bg-surface-low transition-state"
                >
                  <span className="font-mono text-mono-sm text-ink">{project.slug}</span>
                  {project.latestStatus ? <StatusIndicator status={project.latestStatus} /> : null}
                </button>
              ))}
            </div>
          ) : null}

          {matchingDeployments.length > 0 ? (
            <div className="p-gutter-sm">
              <div className="px-gutter-sm py-gutter-xs font-label text-label-caps uppercase text-ink-muted">
                Deployments
              </div>
              {matchingDeployments.map((dep) => (
                <button
                  key={dep.deploymentId}
                  type="button"
                  onClick={() => {
                    onSelectDeployment(dep);
                    onClose();
                  }}
                  className="w-full flex items-center justify-between px-gutter-sm py-gutter-xs rounded hover:bg-surface-low transition-state"
                >
                  <span className="font-mono text-mono-sm text-ink">
                    {dep.slug} / {shortId(dep.deploymentId)}
                  </span>
                  <StatusIndicator status={dep.status} />
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
