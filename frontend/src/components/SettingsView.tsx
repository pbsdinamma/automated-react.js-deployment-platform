import { API_URL, SOCKET_URL } from "../api";
import type { HealthInfo } from "../types";
import { MoonIcon, SunIcon } from "./Icons";

interface SettingsViewProps {
  theme: "light" | "dark";
  health: HealthInfo | null;
  socketConnected: boolean;
  onSetTheme: (theme: "light" | "dark") => void;
}

export function SettingsView({ theme, health, socketConnected, onSetTheme }: SettingsViewProps) {
  return (
    <div className="flex flex-col gap-gutter-xl max-w-2xl">
      <section className="pb-gutter-md border-b border-hairline">
        <h1 className="font-headline text-display-md text-ink">Settings</h1>
      </section>

      <section className="flex flex-col gap-gutter-md">
        <h2 className="font-label text-label-caps uppercase text-ink-muted">Appearance</h2>
        <div className="border-y border-hairline py-gutter-md flex flex-wrap items-center justify-between gap-gutter-md">
          <div>
            <div className="font-title text-title-sm text-ink">Color mode</div>
            <p className="font-body text-body-sm text-ink-muted">
              Switch between Editorial Light (#F6F5F1) and Editorial Dark (#0E0E10).
            </p>
          </div>

          <div className="inline-flex rounded border border-hairline overflow-hidden">
            <button
              type="button"
              aria-pressed={theme === "light"}
              onClick={() => onSetTheme("light")}
              className={`inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs font-label text-label-lg transition-state ${
                theme === "light"
                  ? "bg-surface-container text-ink"
                  : "text-ink-muted hover:bg-surface-low"
              }`}
            >
              <SunIcon />
              <span>Light</span>
            </button>
            <button
              type="button"
              aria-pressed={theme === "dark"}
              onClick={() => onSetTheme("dark")}
              className={`inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs border-l border-hairline font-label text-label-lg transition-state ${
                theme === "dark"
                  ? "bg-surface-container text-ink"
                  : "text-ink-muted hover:bg-surface-low"
              }`}
            >
              <MoonIcon />
              <span>Dark</span>
            </button>
          </div>
        </div>
      </section>

      <section className="flex flex-col gap-gutter-sm">
        <h2 className="font-label text-label-caps uppercase text-ink-muted">Control Plane</h2>
        <dl className="divide-y divide-hairline border-y border-hairline">
          <div className="py-gutter-sm flex items-center justify-between gap-gutter-md">
            <dt className="font-body text-body-sm text-ink-muted">API endpoint</dt>
            <dd className="font-mono text-mono-sm text-ink">{API_URL}</dd>
          </div>
          <div className="py-gutter-sm flex items-center justify-between gap-gutter-md">
            <dt className="font-body text-body-sm text-ink-muted">Socket.io gateway</dt>
            <dd className="font-mono text-mono-sm text-ink inline-flex items-center gap-gutter-xs">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  socketConnected ? "bg-status-green" : "bg-status-amber"
                }`}
              />
              <span>{SOCKET_URL}</span>
            </dd>
          </div>
          <div className="py-gutter-sm flex items-center justify-between gap-gutter-md">
            <dt className="font-body text-body-sm text-ink-muted">Build runner</dt>
            <dd className="font-mono text-mono-sm text-ink uppercase">
              {health?.runner ?? "unreachable"}
            </dd>
          </div>
          <div className="py-gutter-sm flex items-center justify-between gap-gutter-md">
            <dt className="font-body text-body-sm text-ink-muted">AWS region</dt>
            <dd className="font-mono text-mono-sm text-ink">{health?.region ?? "—"}</dd>
          </div>
          <div className="py-gutter-sm flex items-center justify-between gap-gutter-md">
            <dt className="font-body text-body-sm text-ink-muted">Proxy base domain</dt>
            <dd className="font-mono text-mono-sm text-ink">{health?.proxyBaseDomain ?? "—"}</dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
