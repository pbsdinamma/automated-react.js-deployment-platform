import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import {
  createProject,
  fetchDeployment,
  fetchDeployments,
  fetchHealth,
  fetchLogs,
  fetchProjects,
  rollbackProject,
  shortId,
  SOCKET_URL,
  triggerDeploy,
} from "./api";
import { CommandPalette } from "./components/CommandPalette";
import { DeploymentDetailView } from "./components/DeploymentDetailView";
import { DomainsView } from "./components/DomainsView";
import { MenuIcon, MoonIcon, SunIcon } from "./components/Icons";
import { OverviewView } from "./components/OverviewView";
import { SettingsView } from "./components/SettingsView";
import { Sidebar } from "./components/Sidebar";
import type {
  DeploymentRecord,
  DeploymentStatus,
  HealthInfo,
  LogEntry,
  NavTab,
  ProjectSummary,
} from "./types";

function getInitialTheme(): "light" | "dark" {
  try {
    const stored = window.localStorage.getItem("shipyard-theme");
    if (stored === "dark" || stored === "light") return stored;
  } catch {
    // Ignore storage errors.
  }
  return "light";
}

function getInitialDeploymentIdFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search);
  return params.get("deployment");
}

export default function App() {
  const [theme, setTheme] = useState<"light" | "dark">(getInitialTheme);
  const [activeTab, setActiveTab] = useState<NavTab>(() =>
    getInitialDeploymentIdFromUrl() ? "deployments" : "overview"
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [deployments, setDeployments] = useState<DeploymentRecord[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);

  const [selectedDeploymentId, setSelectedDeploymentId] = useState<string | null>(
    getInitialDeploymentIdFromUrl
  );
  const [selectedDeployment, setSelectedDeployment] = useState<DeploymentRecord | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [socketConnected, setSocketConnected] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [redeployingId, setRedeployingId] = useState<string | null>(null);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [feedbackText, setFeedbackText] = useState<string | null>(null);
  const [rollbackNotice, setRollbackNotice] = useState<string | null>(null);

  const socketRef = useRef<Socket | null>(null);
  const activeChannelRef = useRef<string | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    try {
      window.localStorage.setItem("shipyard-theme", theme);
    } catch {
      // Ignore storage errors.
    }
  }, [theme]);

  // Global Cmd/Ctrl+K shortcut for quick navigation palette.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if (event.key === "Escape") {
        setPaletteOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Sync selectedDeploymentId into URL query string so refreshes stay on the detail screen.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (selectedDeploymentId) {
      url.searchParams.set("deployment", selectedDeploymentId);
    } else {
      url.searchParams.delete("deployment");
    }
    window.history.replaceState({}, "", url.toString());
  }, [selectedDeploymentId]);

  const refreshWorkspace = useCallback(async () => {
    try {
      const [healthRes, projectsRes, deploymentsRes] = await Promise.allSettled([
        fetchHealth(),
        fetchProjects(),
        fetchDeployments({ limit: 50 }),
      ]);

      if (healthRes.status === "fulfilled") {
        setHealth(healthRes.value);
      }
      if (projectsRes.status === "fulfilled") {
        setProjects(projectsRes.value);
      }
      if (deploymentsRes.status === "fulfilled") {
        setDeployments(deploymentsRes.value);
        setApiError(null);
      } else {
        setApiError(
          deploymentsRes.reason instanceof Error
            ? deploymentsRes.reason.message
            : "Unable to reach api-server"
        );
      }
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void refreshWorkspace();
    const timer = window.setInterval(() => void refreshWorkspace(), 10_000);
    return () => window.clearInterval(timer);
  }, [refreshWorkspace]);

  // Persistent Socket.io connection for live build logs & status transitions.
  useEffect(() => {
    const socket = io(SOCKET_URL, {
      transports: ["websocket", "polling"],
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
    });
    socketRef.current = socket;

    socket.on("connect", () => {
      setSocketConnected(true);
      if (activeChannelRef.current) {
        socket.emit("subscribe", activeChannelRef.current);
      }
    });

    socket.on("disconnect", () => {
      setSocketConnected(false);
    });

    socket.on("message", (payload: LogEntry) => {
      if (!payload?.deploymentId || `logs:${payload.deploymentId}` !== activeChannelRef.current) {
        return;
      }
      setLogs((prev) => {
        if (payload.eventId && prev.some((item) => item.eventId === payload.eventId)) {
          return prev;
        }
        return [...prev, payload];
      });
    });

    socket.on("status", (payload: { deploymentId: string; status: DeploymentStatus }) => {
      if (!payload?.deploymentId || !payload.status) return;
      setDeployments((prev) =>
        prev.map((dep) =>
          dep.deploymentId === payload.deploymentId ? { ...dep, status: payload.status } : dep
        )
      );
      setSelectedDeployment((prev) =>
        prev && prev.deploymentId === payload.deploymentId
          ? {
              ...prev,
              status: payload.status,
              updatedAt: new Date().toISOString(),
              ...(payload.status === "READY" ? { activeDeploymentId: payload.deploymentId } : {}),
            }
          : prev
      );
      if (payload.status === "READY" || payload.status === "FAIL") {
        void refreshWorkspace();
      }
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [refreshWorkspace]);

  // Hydrate deployment detail + historical ClickHouse logs and subscribe to live room.
  useEffect(() => {
    const socket = socketRef.current;

    if (activeChannelRef.current && socket) {
      socket.emit("unsubscribe", activeChannelRef.current);
      activeChannelRef.current = null;
    }

    if (!selectedDeploymentId) {
      setSelectedDeployment(null);
      setLogs([]);
      return;
    }

    let cancelled = false;
    setLogsLoading(true);
    setLogs([]);
    setRollbackNotice(null);

    const channel = `logs:${selectedDeploymentId}`;
    activeChannelRef.current = channel;
    socket?.emit("subscribe", channel);

    void Promise.allSettled([
      fetchDeployment(selectedDeploymentId),
      fetchLogs(selectedDeploymentId),
    ]).then(([depRes, logsRes]) => {
      if (cancelled) return;
      if (depRes.status === "fulfilled") {
        setSelectedDeployment(depRes.value);
      }
      if (logsRes.status === "fulfilled") {
        setLogs(logsRes.value);
      }
      setLogsLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [selectedDeploymentId]);

  const handleDeploy = async (gitURL: string, slug?: string): Promise<boolean> => {
    setSubmitting(true);
    setApiError(null);
    try {
      const created = await createProject(gitURL, slug);
      const projectId = created.data.project.id;
      const queued = await triggerDeploy(projectId);

      const nowIso = new Date().toISOString();
      const newRecord: DeploymentRecord = {
        deploymentId: queued.deploymentId,
        projectId,
        projectName: created.data.project.name,
        slug: created.data.project.slug,
        gitURL: created.data.project.gitURL,
        status: "QUEUED",
        url: queued.url,
        region: health?.region,
        runner: health?.runner,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      setFeedbackText(`Queued ${created.data.project.slug}`);
      setSelectedDeployment(newRecord);
      setSelectedDeploymentId(queued.deploymentId);
      setActiveTab("deployments");
      void refreshWorkspace();
      return true;
    } catch (err) {
      setApiError(err instanceof Error ? err.message : "Failed to queue deployment");
      return false;
    } finally {
      setSubmitting(false);
    }
  };

  const handleRedeploy = async (projectId: string): Promise<void> => {
    setRedeployingId(projectId);
    setApiError(null);
    try {
      const queued = await triggerDeploy(projectId);
      const project = projects.find((p) => p.id === projectId);
      const nowIso = new Date().toISOString();
      const newRecord: DeploymentRecord = {
        deploymentId: queued.deploymentId,
        projectId,
        projectName: project?.name,
        slug: project?.slug ?? "project",
        gitURL: project?.gitURL,
        status: "QUEUED",
        url: queued.url,
        region: health?.region,
        runner: health?.runner,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      setSelectedDeployment(newRecord);
      setSelectedDeploymentId(queued.deploymentId);
      setActiveTab("deployments");
      void refreshWorkspace();
    } catch (err) {
      setApiError(err instanceof Error ? err.message : "Failed to redeploy project");
    } finally {
      setRedeployingId(null);
    }
  };

  const handleRollback = async (projectId: string, deploymentId: string): Promise<void> => {
    setRollingBackId(deploymentId);
    setRollbackNotice(null);
    setApiError(null);
    try {
      await rollbackProject(projectId, deploymentId);
      setDeployments((prev) =>
        prev.map((dep) =>
          dep.projectId === projectId ? { ...dep, activeDeploymentId: deploymentId } : dep
        )
      );
      setSelectedDeployment((prev) =>
        prev && prev.projectId === projectId
          ? { ...prev, activeDeploymentId: deploymentId }
          : prev
      );
      setRollbackNotice(`Pointed to ${shortId(deploymentId)}`);
      void refreshWorkspace();
    } catch (err) {
      setApiError(err instanceof Error ? err.message : "Rollback failed");
    } finally {
      setRollingBackId(null);
    }
  };

  const handleSelectDeployment = (dep: DeploymentRecord) => {
    setSelectedDeployment(dep);
    setSelectedDeploymentId(dep.deploymentId);
    setActiveTab("deployments");
  };

  const handleSelectProject = (project: ProjectSummary) => {
    if (project.latestDeploymentId) {
      const match = deployments.find((d) => d.deploymentId === project.latestDeploymentId);
      if (match) {
        handleSelectDeployment(match);
        return;
      }
      setSelectedDeploymentId(project.latestDeploymentId);
      setActiveTab("deployments");
      return;
    }
    setActiveTab("domains");
  };

  const handleNavigate = (tab: NavTab) => {
    setActiveTab(tab);
    if (tab !== "deployments") {
      setSelectedDeploymentId(null);
    } else if (tab === "deployments") {
      setSelectedDeploymentId(null);
    }
  };

  const projectHistory = useMemo(() => {
    if (!selectedDeployment) return [];
    return deployments.filter((dep) => dep.projectId === selectedDeployment.projectId);
  }, [deployments, selectedDeployment]);

  const breadcrumbContent = () => {
    if (activeTab === "deployments" && selectedDeployment) {
      return (
        <>
          <button
            type="button"
            onClick={() => handleNavigate("overview")}
            className="text-ink-muted hover:text-ink transition-state"
          >
            Shipyard
          </button>
          <span className="text-ink-muted">/</span>
          <span className="text-ink-muted">{selectedDeployment.slug}</span>
          <span className="text-ink-muted">/</span>
          <span className="text-ink">{shortId(selectedDeployment.deploymentId)}</span>
        </>
      );
    }
    const label = activeTab.charAt(0).toUpperCase() + activeTab.slice(1);
    return (
      <>
        <span className="text-ink-muted">Shipyard</span>
        <span className="text-ink-muted">/</span>
        <span className="text-ink">{label}</span>
      </>
    );
  };

  return (
    <div className="min-h-screen flex bg-canvas text-ink">
      <Sidebar
        activeTab={activeTab}
        selectedProjectSlug={selectedDeployment?.slug ?? null}
        projects={projects}
        health={health}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onNavigate={handleNavigate}
        onSelectProject={handleSelectProject}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Thin 44px Top Bar */}
        <header className="h-11 px-gutter-md sm:px-gutter-xl border-b border-hairline flex items-center justify-between gap-gutter-md sticky top-0 bg-canvas z-20">
          <div className="flex items-center gap-gutter-sm min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden text-ink-muted hover:text-ink"
            >
              <MenuIcon />
            </button>
            <nav
              aria-label="Breadcrumb"
              className="flex items-center gap-gutter-sm font-mono text-mono-sm truncate"
            >
              {breadcrumbContent()}
            </nav>
          </div>

          <div className="flex items-center gap-gutter-sm shrink-0">
            <button
              type="button"
              onClick={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
              className="inline-flex items-center justify-center p-1.5 rounded border border-hairline text-ink-muted hover:text-ink hover:bg-surface-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal-orange transition-state"
            >
              {theme === "dark" ? <SunIcon /> : <MoonIcon />}
            </button>

            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded border border-hairline font-mono text-mono-sm text-ink-muted hover:text-ink hover:bg-surface-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal-orange transition-state"
            >
              <span className="hidden sm:inline">Search</span>
              <kbd className="px-1 rounded-sm bg-surface-low text-ink">⌘K</kbd>
            </button>
          </div>
        </header>

        <main className="flex-1 px-gutter-md sm:px-gutter-xl py-gutter-lg">
          {activeTab !== "overview" && apiError ? (
            <div
              role="alert"
              className="mb-gutter-lg py-gutter-sm px-gutter-md border border-status-red rounded bg-surface-low flex items-center justify-between gap-gutter-md font-mono text-mono-sm text-status-red-text"
            >
              <span>{apiError}</span>
              <button
                type="button"
                onClick={() => setApiError(null)}
                className="text-ink-muted hover:text-ink underline"
              >
                Dismiss
              </button>
            </div>
          ) : null}

          {activeTab === "overview" ? (
            <OverviewView
              deployments={deployments}
              loading={loadingList}
              submitting={submitting}
              feedbackText={feedbackText}
              errorText={apiError}
              onDeploy={handleDeploy}
              onSelectDeployment={handleSelectDeployment}
            />
          ) : null}

          {activeTab === "deployments" && selectedDeployment ? (
            <DeploymentDetailView
              deployment={selectedDeployment}
              projectHistory={projectHistory}
              logs={logs}
              logsLoading={logsLoading}
              socketConnected={socketConnected}
              rollingBackId={rollingBackId}
              redeploying={redeployingId === selectedDeployment.projectId}
              rollbackNotice={rollbackNotice}
              onRollback={handleRollback}
              onRedeploy={handleRedeploy}
              onSelectDeployment={handleSelectDeployment}
            />
          ) : null}

          {activeTab === "deployments" && !selectedDeployment ? (
            <OverviewView
              deployments={deployments}
              loading={loadingList}
              submitting={submitting}
              feedbackText={feedbackText}
              errorText={apiError}
              showDeployBar={false}
              heading="All deployments"
              onDeploy={handleDeploy}
              onSelectDeployment={handleSelectDeployment}
            />
          ) : null}

          {activeTab === "domains" ? (
            <DomainsView
              projects={projects}
              redeployingProjectId={redeployingId}
              onRedeploy={handleRedeploy}
              onSelectProject={handleSelectProject}
            />
          ) : null}

          {activeTab === "settings" ? (
            <SettingsView
              theme={theme}
              health={health}
              socketConnected={socketConnected}
              onSetTheme={setTheme}
            />
          ) : null}
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        projects={projects}
        deployments={deployments}
        theme={theme}
        onClose={() => setPaletteOpen(false)}
        onNavigate={handleNavigate}
        onSelectDeployment={handleSelectDeployment}
        onSelectProject={handleSelectProject}
        onToggleTheme={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
      />
    </div>
  );
}
