import { useEffect, useState } from "react";
import { normalizeGitUrl } from "../api";

interface DeployBarProps {
  submitting: boolean;
  feedbackText: string | null;
  errorText: string | null;
  onDeploy: (gitURL: string, slug?: string) => Promise<boolean>;
}

export function DeployBar({ submitting, feedbackText, errorText, onDeploy }: DeployBarProps) {
  const [repoInput, setRepoInput] = useState("");
  const [slugInput, setSlugInput] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (errorText) {
      setLocalError(null);
    }
  }, [errorText]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = repoInput.trim();
    if (!raw) {
      setLocalError("No deployments yet. Paste a GitHub repository URL above.");
      return;
    }

    const gitURL = normalizeGitUrl(raw);
    try {
      const parsed = new URL(gitURL);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        throw new Error("invalid protocol");
      }
    } catch {
      setLocalError("Enter a valid http:// or https:// repository URL.");
      return;
    }

    const cleanSlug = slugInput.trim().toLowerCase() || undefined;
    if (cleanSlug && !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(cleanSlug)) {
      setLocalError("Slug must be lowercase alphanumeric with optional hyphens.");
      return;
    }

    setLocalError(null);
    const ok = await onDeploy(gitURL, cleanSlug);
    if (ok) {
      setRepoInput("");
      setSlugInput("");
    }
  };

  const displayError = localError || errorText;

  return (
    <section className="flex flex-col gap-gutter-md pb-gutter-lg border-b border-hairline">
      <div className="flex flex-wrap items-baseline justify-between gap-gutter-md">
        <h1 className="font-headline text-display-md text-ink">Overview</h1>
        <span
          className={`font-mono text-mono-sm ${
            displayError ? "text-status-red-text" : "text-ink-muted"
          }`}
        >
          {displayError ?? feedbackText ?? "Ready to deploy"}
        </span>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-gutter-sm">
        <label className="flex-1 flex items-center border border-hairline rounded bg-canvas dark:bg-surface-low focus-within:ring-2 focus-within:ring-signal-orange focus-within:border-signal-orange">
          <span className="px-gutter-sm font-mono text-mono-sm text-ink-muted border-r border-hairline select-none py-gutter-sm">
            https://
          </span>
          <input
            id="deploy-repo-url"
            name="gitURL"
            type="text"
            value={repoInput}
            onChange={(e) => setRepoInput(e.target.value)}
            placeholder="github.com/owner/repo"
            disabled={submitting}
            aria-label="GitHub repository URL"
            className="w-full bg-transparent border-0 px-gutter-sm py-gutter-sm font-mono text-mono-md text-ink placeholder:text-ink-muted focus:ring-0 focus:outline-none disabled:opacity-60"
          />
        </label>

        <label className="sm:w-44 border border-hairline rounded bg-canvas dark:bg-surface-low focus-within:ring-2 focus-within:ring-signal-orange focus-within:border-signal-orange">
          <input
            id="deploy-project-slug"
            name="slug"
            type="text"
            value={slugInput}
            onChange={(e) => setSlugInput(e.target.value)}
            placeholder="slug (optional)"
            disabled={submitting}
            aria-label="Optional project slug"
            className="w-full bg-transparent border-0 px-gutter-sm py-gutter-sm font-mono text-mono-md text-ink placeholder:text-ink-muted focus:ring-0 focus:outline-none disabled:opacity-60"
          />
        </label>

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center justify-center gap-gutter-sm px-gutter-md py-gutter-sm rounded bg-signal-orange text-on-primary font-label text-label-lg hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-signal-orange transition-state shrink-0 disabled:opacity-60"
        >
          <span>{submitting ? "Queueing…" : "Deploy"}</span>
          <kbd className="px-1 rounded-sm bg-black/15 font-mono text-mono-sm">Enter</kbd>
        </button>
      </form>
    </section>
  );
}
