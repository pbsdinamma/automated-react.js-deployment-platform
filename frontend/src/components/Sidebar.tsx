import type { HealthInfo, NavTab, ProjectSummary } from "../types";
import { CloseIcon } from "./Icons";
import { statusDotClass } from "./StatusIndicator";

interface SidebarProps {
  activeTab: NavTab;
  selectedProjectSlug: string | null;
  projects: ProjectSummary[];
  health: HealthInfo | null;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onNavigate: (tab: NavTab) => void;
  onSelectProject: (project: ProjectSummary) => void;
}

const NAV_ITEMS: Array<{ id: NavTab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "deployments", label: "Deployments" },
  { id: "domains", label: "Domains" },
  { id: "settings", label: "Settings" },
];

export function Sidebar({
  activeTab,
  selectedProjectSlug,
  projects,
  health,
  mobileOpen,
  onCloseMobile,
  onNavigate,
  onSelectProject,
}: SidebarProps) {
  const sidebarBody = (
    <aside className="w-60 shrink-0 border-r border-hairline bg-surface flex flex-col justify-between min-h-screen">
      <div>
        <div className="h-11 px-gutter-md border-b border-hairline flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              onNavigate("overview");
              onCloseMobile();
            }}
            className="font-headline text-title-sm text-ink tracking-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal-orange rounded-sm"
          >
            Shipyard
          </button>
          <div className="flex items-center gap-gutter-sm">
            <span className="font-mono text-mono-sm text-ink-muted">v1.0</span>
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation"
              className="lg:hidden text-ink-muted hover:text-ink"
            >
              <CloseIcon />
            </button>
          </div>
        </div>

        <nav
          aria-label="Workspace"
          className="p-gutter-sm flex flex-col gap-gutter-xs border-b border-hairline"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? "page" : undefined}
                onClick={() => {
                  onNavigate(item.id);
                  onCloseMobile();
                }}
                className={`text-left px-gutter-sm py-gutter-xs rounded transition-state focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal-orange ${
                  isActive
                    ? "bg-surface-low font-label text-label-lg text-ink"
                    : "font-body text-body-md text-ink-muted hover:bg-surface-low hover:text-ink"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="p-gutter-md flex flex-col gap-gutter-sm">
          <div className="flex items-center justify-between">
            <h2 className="font-label text-label-caps uppercase text-ink-muted">Projects</h2>
            <span className="font-mono text-mono-sm text-ink-muted tabular-nums">
              {projects.length}
            </span>
          </div>

          {projects.length === 0 ? (
            <p className="font-body text-body-sm text-ink-muted px-gutter-xs">
              No projects yet.
            </p>
          ) : (
            <ul className="flex flex-col gap-gutter-xs">
              {projects.map((project) => {
                const isSelected =
                  selectedProjectSlug === project.slug && activeTab === "deployments";
                return (
                  <li key={project.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectProject(project);
                        onCloseMobile();
                      }}
                      className={`w-full flex items-center justify-between gap-gutter-sm px-gutter-sm py-gutter-xs rounded transition-state focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal-orange ${
                        isSelected ? "bg-surface-low" : "hover:bg-surface-low"
                      }`}
                    >
                      <span className="font-mono text-mono-sm text-ink truncate">
                        {project.slug}
                      </span>
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusDotClass(
                          project.latestStatus
                        )}`}
                        aria-hidden="true"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      <div className="p-gutter-md border-t border-hairline flex items-center justify-between gap-gutter-sm">
        <span className="font-mono text-mono-sm text-ink-muted truncate">
          {health?.region ?? "offline"}
        </span>
        <span className="font-mono text-mono-sm text-ink-muted uppercase">
          {health?.runner ?? "—"}
        </span>
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden lg:block sticky top-0 h-screen overflow-y-auto shrink-0">
        {sidebarBody}
      </div>

      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/40" onClick={onCloseMobile} aria-hidden="true" />
          <div className="relative z-10 h-full overflow-y-auto">{sidebarBody}</div>
        </div>
      ) : null}
    </>
  );
}
