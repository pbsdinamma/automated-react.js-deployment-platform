import type { DeploymentRecord } from "../types";

interface WeeklyActivityPanelProps {
  deployments: DeploymentRecord[];
}

const DAY_LABELS = ["M", "T", "W", "T", "F", "S", "S"];

export function WeeklyActivityPanel({ deployments }: WeeklyActivityPanelProps) {
  const now = Date.now();
  const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;
  const weekCounts = [0, 0, 0, 0, 0, 0, 0];
  let totalThisWeek = 0;

  for (const dep of deployments) {
    const createdMs = new Date(dep.createdAt).getTime();
    if (createdMs >= sevenDaysAgo) {
      totalThisWeek += 1;
      // Map JS getDay() (Sun=0..Sat=6) to Mon=0..Sun=6
      const jsDay = new Date(createdMs).getDay();
      const idx = (jsDay + 6) % 7;
      weekCounts[idx] += 1;
    }
  }

  const maxCount = Math.max(1, ...weekCounts);

  const readyDurations = deployments
    .filter((d) => d.status === "READY")
    .map((d) =>
      Math.max(0, Math.round((new Date(d.updatedAt).getTime() - new Date(d.createdAt).getTime()) / 1000))
    )
    .sort((a, b) => a - b);

  let medianBuild = "—";
  if (readyDurations.length > 0) {
    const mid = Math.floor(readyDurations.length / 2);
    const sec =
      readyDurations.length % 2 === 0
        ? Math.round((readyDurations[mid - 1] + readyDurations[mid]) / 2)
        : readyDurations[mid];
    medianBuild = sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${sec % 60}s`;
  }

  const finished = deployments.filter((d) => d.status === "READY" || d.status === "FAIL");
  const readyCount = finished.filter((d) => d.status === "READY").length;
  const successRate =
    finished.length > 0 ? `${((readyCount / finished.length) * 100).toFixed(1)}%` : "—";

  return (
    <aside className="col-span-12 lg:col-span-3 border-t lg:border-t-0 lg:border-l border-hairline pt-gutter-lg lg:pt-0 lg:pl-gutter-lg flex flex-col gap-gutter-md">
      <div className="flex items-baseline justify-between gap-gutter-sm">
        <h2 className="font-label text-label-caps uppercase text-ink-muted">This week</h2>
        <span className="font-mono text-mono-sm text-ink tabular-nums">
          {totalThisWeek} {totalThisWeek === 1 ? "deploy" : "deploys"}
        </span>
      </div>

      <div className="pt-gutter-md border-t border-hairline">
        <div className="h-32 flex items-end justify-between gap-gutter-sm" role="img" aria-label="Deployments per day this week">
          {weekCounts.map((count, index) => {
            const pct = count === 0 ? 4 : Math.max(12, Math.round((count / maxCount) * 100));
            return (
              <div
                key={`${DAY_LABELS[index]}-${index}`}
                className="flex-1 h-full flex flex-col justify-end items-center gap-gutter-xs"
                title={`${count} deploy${count === 1 ? "" : "s"}`}
              >
                <div
                  className={`w-full rounded-sm transition-state ${
                    count === 0 ? "bg-hairline" : "bg-ink"
                  }`}
                  style={{ height: `${pct}%` }}
                />
                <span className="font-mono text-mono-sm text-ink-muted">{DAY_LABELS[index]}</span>
              </div>
            );
          })}
        </div>
      </div>

      <dl className="pt-gutter-md border-t border-hairline flex flex-col gap-gutter-sm">
        <div className="flex items-center justify-between">
          <dt className="font-body text-body-sm text-ink-muted">Median build</dt>
          <dd className="font-mono text-mono-sm text-ink tabular-nums">{medianBuild}</dd>
        </div>
        <div className="flex items-center justify-between">
          <dt className="font-body text-body-sm text-ink-muted">Success rate</dt>
          <dd className="font-mono text-mono-sm text-ink tabular-nums">{successRate}</dd>
        </div>
      </dl>
    </aside>
  );
}
