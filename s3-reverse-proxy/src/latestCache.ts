interface CacheEntry {
  deploymentId: string;
  expiresAt: number;
}

const SAFE_ID_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

export interface LatestPointerCacheOptions {
  bucketBaseUrl: string;
  ttlMs?: number;
  fetchTimeoutMs?: number;
  fetchFn?: typeof fetch;
  nowFn?: () => number;
}

/**
 * Resolves and caches __outputs/<subdomain>/latest.json in memory for 30s (configurable).
 * Deduplicates concurrent requests for the same subdomain on cold cache.
 */
export class LatestDeploymentCache {
  private readonly bucketBaseUrl: string;
  private readonly ttlMs: number;
  private readonly fetchTimeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly nowFn: () => number;
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<string | null>>();

  constructor(options: LatestPointerCacheOptions) {
    this.bucketBaseUrl = options.bucketBaseUrl.replace(/\/+$/, "");
    this.ttlMs = options.ttlMs ?? 30_000;
    this.fetchTimeoutMs = options.fetchTimeoutMs ?? 5_000;
    this.fetchFn = options.fetchFn ?? fetch;
    this.nowFn = options.nowFn ?? Date.now;
  }

  async getLatestDeploymentId(subdomain: string): Promise<string | null> {
    const now = this.nowFn();
    const cached = this.cache.get(subdomain);
    if (cached && cached.expiresAt > now) {
      return cached.deploymentId;
    }

    const existing = this.inFlight.get(subdomain);
    if (existing) {
      return existing;
    }

    const lookup = this.fetchLatest(subdomain).finally(() => {
      this.inFlight.delete(subdomain);
    });
    this.inFlight.set(subdomain, lookup);
    return lookup;
  }

  private async fetchLatest(subdomain: string): Promise<string | null> {
    const url = `${this.bucketBaseUrl}/__outputs/${encodeURIComponent(subdomain)}/latest.json`;
    const response = await this.fetchFn(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(this.fetchTimeoutMs),
    });

    if (response.status === 404 || response.status === 403) {
      return null;
    }

    if (!response.ok) {
      throw new Error(`Failed to fetch latest.json for "${subdomain}" (HTTP ${response.status})`);
    }

    const body = (await response.json()) as { deploymentId?: unknown };
    if (typeof body.deploymentId !== "string" || !SAFE_ID_REGEX.test(body.deploymentId) || body.deploymentId.includes("..")) {
      throw new Error(`Invalid deploymentId in latest.json for "${subdomain}"`);
    }

    this.cache.set(subdomain, {
      deploymentId: body.deploymentId,
      expiresAt: this.nowFn() + this.ttlMs,
    });

    return body.deploymentId;
  }

  invalidate(subdomain: string): void {
    this.cache.delete(subdomain);
  }

  clear(): void {
    this.cache.clear();
  }
}
