import path from "node:path";

/**
 * Deterministic per-run configuration for the LTI e2e harness. Every process
 * (runner, workers, global setup) derives the same values from the environment
 * plus fixed defaults, so no cross-process state is needed.
 */
export type AppMode = "source" | "image";

export interface E2eConfig {
  repoRoot: string;
  logDir: string;
  /**
   * `source` boots every app from the working tree in dev mode; `image` runs
   * prebuilt container images instead (migrations also run from the images).
   */
  appMode: AppMode;
  /** Image references, required and only used when appMode is "image". */
  webImage: string;
  portalImage: string;
  daemonImage: string;
  portBase: number;
  webPort: number;
  portalPort: number;
  weknoraPort: number;
  canvasPort: number;
  /** Port for the daemon watch loop's /healthz endpoint. */
  daemonHealthPort: number;
  /** Origin only, without the application base path. */
  webOrigin: string;
  portalOrigin: string;
  /** Application base path without a trailing slash; empty string for root. */
  webBasePath: string;
  portalBasePath: string;
  weknoraBaseUrl: string;
  canvasBaseUrl: string;
  /** Shared secret between web and fake WeKnora for /lti/tickets/redeem. */
  ltiSharedSecret: string;
  /** Platform API key the daemon presents to fake WeKnora (X-API-Key). */
  weknoraPlatformApiKey: string;
  webDbUrl: string;
  webDbAdminUrl: string;
  provisioningDbUrl: string;
  provisioningDbAdminUrl: string;
}

const DEFAULT_PORT_BASE = 4300;
const WEB_DB_NAME = "sjtu_knowledge_e2e";
const PROVISIONING_DB_NAME = "provisioning_e2e";
const DEFAULT_WEB_DB_ADMIN_URL = "postgresql://postgres:postgres@127.0.0.1:5433/postgres";
const DEFAULT_PROVISIONING_DB_ADMIN_URL =
  "postgresql://provisioning:provisioning@127.0.0.1:5435/postgres";

export const LTI_E2E_SHARED_SECRET = "lti-e2e-handoff-secret";
export const LTI_E2E_PLATFORM_API_KEY = "lti-e2e-platform-api-key";

/**
 * Budget for specs that cold-boot a dev server or run the daemon. Applied via
 * describe.configure for tests and test.setTimeout for hooks: describe.configure
 * only lifts the per-test budget, so hooks keep the 90s project timeout unless
 * they set their own.
 */
export const SPEC_TIMEOUT_MS = 240_000;

/**
 * Budget for assertions that wait on the dev server's client module graph. A
 * first navigation to a route can spend most of the default 15s expect timeout
 * inside Vite cold compiles, so the bare default flakes on a cold module cache.
 */
export const UI_BOOT_TIMEOUT_MS = 30_000;

function requireIntegerEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got ${raw}`);
  }
  return value;
}

function resolveAppMode(): AppMode {
  const raw = process.env.LTI_E2E_APP_MODE ?? "source";
  if (raw !== "source" && raw !== "image") {
    throw new Error(`LTI_E2E_APP_MODE must be "source" or "image", got ${raw}`);
  }
  return raw;
}

function resolveBasePath(name: string, fallback: string): string {
  const configured = (process.env[name] ?? fallback).trim();
  if (configured === "") return "";
  if (!configured.startsWith("/") || configured.startsWith("//") || /[?#\\]/u.test(configured)) {
    throw new Error(`${name} must be an absolute URL path`);
  }
  return configured.replace(/\/+$/u, "");
}

/** Pathname for a web route under the configured base path. */
export function webPath(config: Pick<E2eConfig, "webBasePath">, path = "/"): string {
  return `${config.webBasePath}${path.startsWith("/") ? path : `/${path}`}`;
}

/** Pathname for a portal route under the configured base path. */
export function portalPath(config: Pick<E2eConfig, "portalBasePath">, path = "/"): string {
  return `${config.portalBasePath}${path.startsWith("/") ? path : `/${path}`}`;
}

/** Absolute URL for the web base or a base-aware route. */
export function webUrl(config: Pick<E2eConfig, "webOrigin" | "webBasePath">, path = "/"): string {
  return `${config.webOrigin}${webPath(config, path)}`;
}

/** Absolute URL for the portal base or a base-aware route. */
export function portalUrl(
  config: Pick<E2eConfig, "portalOrigin" | "portalBasePath">,
  path = "/",
): string {
  return `${config.portalOrigin}${portalPath(config, path)}`;
}

function requireImageEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") {
    throw new Error(`${name} is required when LTI_E2E_APP_MODE=image`);
  }
  return value;
}

export function resolveConfig(): E2eConfig {
  // config.ts lives at <repo>/e2e/harness/config.ts.
  const repoRoot = path.resolve(import.meta.dirname, "..", "..");
  const portBase = requireIntegerEnv("LTI_E2E_PORT_BASE", DEFAULT_PORT_BASE);
  const webDbAdminUrl = process.env.LTI_E2E_WEB_DB_ADMIN_URL ?? DEFAULT_WEB_DB_ADMIN_URL;
  const provisioningDbAdminUrl =
    process.env.LTI_E2E_PROVISIONING_DB_ADMIN_URL ?? DEFAULT_PROVISIONING_DB_ADMIN_URL;
  const appMode = resolveAppMode();
  const subpath = ["1", "true", "yes"].includes((process.env.LTI_E2E_SUBPATH ?? "").toLowerCase());
  const webBasePath = resolveBasePath("LTI_E2E_WEB_BASE_PATH", subpath ? "/web" : "");
  const portalBasePath = resolveBasePath(
    "LTI_E2E_PORTAL_BASE_PATH",
    subpath ? "/provisioning" : "",
  );
  const webOrigin = `http://127.0.0.1:${portBase}`;
  const portalOrigin = `http://127.0.0.1:${portBase + 1}`;
  return {
    repoRoot,
    logDir: path.join(repoRoot, "e2e", "test-results", "logs"),
    appMode,
    webImage: appMode === "image" ? requireImageEnv("LTI_E2E_WEB_IMAGE") : "",
    portalImage: appMode === "image" ? requireImageEnv("LTI_E2E_PORTAL_IMAGE") : "",
    daemonImage: appMode === "image" ? requireImageEnv("LTI_E2E_DAEMON_IMAGE") : "",
    portBase,
    webPort: portBase,
    portalPort: portBase + 1,
    weknoraPort: portBase + 2,
    canvasPort: portBase + 3,
    daemonHealthPort: portBase + 4,
    webOrigin,
    portalOrigin,
    webBasePath,
    portalBasePath,
    weknoraBaseUrl: `http://127.0.0.1:${portBase + 2}`,
    canvasBaseUrl: `http://127.0.0.1:${portBase + 3}`,
    ltiSharedSecret: LTI_E2E_SHARED_SECRET,
    weknoraPlatformApiKey: LTI_E2E_PLATFORM_API_KEY,
    webDbUrl: replaceDatabaseName(webDbAdminUrl, WEB_DB_NAME),
    webDbAdminUrl,
    provisioningDbUrl: replaceDatabaseName(provisioningDbAdminUrl, PROVISIONING_DB_NAME),
    provisioningDbAdminUrl,
  };
}

function replaceDatabaseName(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.href;
}
