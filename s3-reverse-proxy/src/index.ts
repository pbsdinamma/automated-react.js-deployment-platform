import http from "node:http";
import path from "node:path";
import httpProxy from "http-proxy";
import { getBucketBaseUrl, loadConfig, type ProxyConfig } from "./config";
import { LatestDeploymentCache } from "./latestCache";

const SUBDOMAIN_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function extractSubdomain(hostHeader: string | undefined, baseDomain: string): string | null {
  if (!hostHeader) {
    return null;
  }
  const hostname = hostHeader.split(":")[0].trim().toLowerCase();
  if (!hostname || hostname === "localhost" || hostname === "127.0.0.1" || hostname === baseDomain) {
    return null;
  }

  let candidate: string;
  if (baseDomain && hostname.endsWith(`.${baseDomain}`)) {
    candidate = hostname.slice(0, -(baseDomain.length + 1));
  } else {
    const parts = hostname.split(".");
    if (parts.length < 2) {
      return null;
    }
    candidate = parts[0];
  }

  if (!SUBDOMAIN_REGEX.test(candidate)) {
    return null;
  }
  return candidate;
}

export function rewriteSpaRequestPath(rawUrl: string | undefined, method: string | undefined): string | null {
  const input = rawUrl ?? "/";
  const queryIndex = input.indexOf("?");
  const rawPathname = queryIndex === -1 ? input : input.slice(0, queryIndex);

  let decodedPathname: string;
  try {
    decodedPathname = decodeURIComponent(rawPathname);
  } catch {
    return null;
  }

  // Reject path traversal segments before URL normalization collapses them.
  if (decodedPathname.includes("\\") || decodedPathname.split("/").includes("..")) {
    return null;
  }

  const parsed = new URL(input, "http://proxy.local");
  const normalizedPathname = path.posix.normalize(parsed.pathname);

  if (normalizedPathname.includes("..")) {
    return null;
  }

  const isNavigationMethod = method === "GET" || method === "HEAD";
  const hasExtension = path.posix.extname(normalizedPathname) !== "";

  if (normalizedPathname === "/" || (isNavigationMethod && !hasExtension)) {
    return `/index.html${parsed.search}`;
  }

  const safePath = normalizedPathname.startsWith("/") ? normalizedPathname : `/${normalizedPathname}`;
  return `${safePath}${parsed.search}`;
}

export function createReverseProxyServer(config: ProxyConfig): {
  server: http.Server;
  proxy: httpProxy;
  cache: LatestDeploymentCache;
} {
  const bucketBaseUrl = getBucketBaseUrl(config);
  const cache = new LatestDeploymentCache({
    bucketBaseUrl,
    ttlMs: config.latestCacheTtlMs,
    fetchTimeoutMs: config.fetchTimeoutMs,
  });

  const proxy = httpProxy.createProxyServer({
    changeOrigin: true,
    autoRewrite: false,
    xfwd: true,
  });

  proxy.on("error", (err, _req, res) => {
    console.error("[s3-reverse-proxy] Upstream proxy error:", err.message);
    if (res instanceof http.ServerResponse && !res.headersSent) {
      res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Bad Gateway: unable to reach deployment origin.");
    }
  });

  const server = http.createServer(async (req, res) => {
    const subdomain = extractSubdomain(req.headers.host, config.baseDomain);

    if (!subdomain) {
      if (req.url === "/health" || req.url === "/_health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "ok", service: "s3-reverse-proxy" }));
        return;
      }
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(
        `Missing or invalid subdomain. Access deployments via http://<slug>.${config.baseDomain}:${config.port}`
      );
      return;
    }

    let deploymentId: string | null;
    try {
      deploymentId = await cache.getLatestDeploymentId(subdomain);
    } catch (err) {
      console.error(
        `[s3-reverse-proxy] Failed resolving latest deployment for "${subdomain}":`,
        err instanceof Error ? err.message : err
      );
      res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Bad Gateway: failed to resolve active deployment.");
      return;
    }

    if (!deploymentId) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(`Deployment not found for subdomain "${subdomain}".`);
      return;
    }

    const rewrittenUrl = rewriteSpaRequestPath(req.url, req.method);
    if (!rewrittenUrl) {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Invalid request path.");
      return;
    }

    req.url = rewrittenUrl;
    const target = `${bucketBaseUrl}/__outputs/${encodeURIComponent(subdomain)}/${encodeURIComponent(deploymentId)}`;

    proxy.web(req, res, {
      target,
      changeOrigin: true,
      ignorePath: false,
    });
  });

  return { server, proxy, cache };
}

function start(): void {
  const config = loadConfig();
  const bucketBaseUrl = getBucketBaseUrl(config);
  const { server, proxy } = createReverseProxyServer(config);

  server.listen(config.port, () => {
    console.log(
      `[s3-reverse-proxy] Listening on http://localhost:${config.port} -> ${bucketBaseUrl}/__outputs/<subdomain>/<deploymentId>`
    );
  });

  const shutdown = (signal: NodeJS.Signals): void => {
    console.log(`[s3-reverse-proxy] Received ${signal}, shutting down...`);
    const timer = setTimeout(() => process.exit(1), 5_000);
    timer.unref();
    server.close(() => {
      proxy.close();
      clearTimeout(timer);
      console.log("[s3-reverse-proxy] Shutdown complete.");
      process.exit(0);
    });
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

if (require.main === module) {
  start();
}
