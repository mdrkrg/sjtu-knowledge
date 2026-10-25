import path from "node:path";
import { portalAppEnv } from "../harness/apps.ts";
import { daemonAppEnv } from "../harness/daemon.ts";

const PORTAL_DATABASE_NAME = "provisioning_dev_fake";

function readPort(env: NodeJS.ProcessEnv, name: string, fallback: number, max = 65535): number {
  const raw = env[name] ?? String(fallback);
  const value = Number(raw);
  if (!/^\d+$/u.test(raw) || !Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new Error(`${name} must be an integer between 1 and ${max}`);
  }
  return value;
}

/** Destructive sandbox operations must never accept an arbitrary DATABASE_URL. */
export function assertPortalSandboxDatabase(databaseUrl: string): void {
  const url = new URL(databaseUrl);
  if (
    url.protocol !== "postgresql:" ||
    url.hostname !== "127.0.0.1" ||
    !/^\d+$/u.test(url.port) ||
    url.pathname !== `/${PORTAL_DATABASE_NAME}` ||
    url.username !== "postgres" ||
    url.password !== "postgres" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    throw new Error("Portal sandbox requires its dedicated loopback development database");
  }
}

/** Build fixed loopback targets and scrubbed child environments for the sandbox. */
export function resolveDevPortalConfig(env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV === "production") throw new Error("Portal sandbox must not run in production");
  const portalPort = readPort(env, "PORTAL_FAKE_PORT_BASE", 4500, 65532);
  const dbPort = readPort(env, "PORTAL_FAKE_DB_PORT", 5437);
  if (dbPort >= portalPort && dbPort <= portalPort + 3) {
    throw new Error("PORTAL_FAKE_DB_PORT must not overlap the four HTTP ports");
  }
  const repoRoot = path.resolve(import.meta.dirname, "..", "..");
  const portalOrigin = `http://127.0.0.1:${portalPort}`;
  const weknoraBaseUrl = `http://127.0.0.1:${portalPort + 1}`;
  const canvasBaseUrl = `http://127.0.0.1:${portalPort + 2}`;
  const controlOrigin = `http://127.0.0.1:${portalPort + 3}`;
  const provisioningDbUrl = `postgresql://postgres:postgres@127.0.0.1:${dbPort}/${PORTAL_DATABASE_NAME}`;
  const upstreams = {
    provisioningDbUrl,
    canvasBaseUrl,
    weknoraBaseUrl,
    weknoraPlatformApiKey: "portal-sandbox-platform-key",
  };
  // Inherit tooling paths, not ambient credentials, proxy settings or Node loaders.
  const commonEnv: NodeJS.ProcessEnv = {
    PATH: env.PATH,
    HOME: env.HOME,
    TMPDIR: env.TMPDIR,
    NODE_ENV: "development",
    HOST: "127.0.0.1",
    PORTAL_FAKE_DB_PORT: String(dbPort),
    ENV_FILE: path.join(repoRoot, "e2e", "dev", ".env.disabled"),
  };
  const portalEnv: NodeJS.ProcessEnv = {
    ...commonEnv,
    ...portalAppEnv(upstreams, {}, portalPort),
    CANVAS_LTI_FRAME_ANCESTORS: `${canvasBaseUrl} ${controlOrigin}`,
    OPS_EMAIL_WHITELIST: "admin@portal.local",
  };
  const daemonEnv: NodeJS.ProcessEnv = {
    ...commonEnv,
    ...daemonAppEnv(upstreams),
    STORAGE: "postgres",
    CANVAS_ADMIN_TOKEN: "",
    LOG_LEVEL: "info",
    MANAGEMENT_BASE_BACKOFF_MS: "1000",
    MANAGEMENT_MAX_BACKOFF_MS: "10000",
    DLQ_BASE_BACKOFF_MS: "1000",
  };
  return {
    ...upstreams,
    repoRoot,
    portalPort,
    controlPort: portalPort + 3,
    dbPort,
    portalOrigin,
    portalBasePath: "",
    controlOrigin,
    logDir: path.join(repoRoot, "e2e", "test-results", "dev-portal", "logs"),
    portalEnv,
    daemonEnv,
  };
}

export type DevPortalConfig = ReturnType<typeof resolveDevPortalConfig>;
