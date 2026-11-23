import { generateKeyPairSync } from "node:crypto";
import path from "node:path";
import type { FakeCanvasLtiOptions } from "../fakes/canvas";
import { type E2eConfig, portalPath, portalUrl } from "./config.ts";
import { startContainerRun } from "./container.ts";
import { ensurePortAvailable, type ProcessHandle, startProcess, waitForUrl } from "./exec.ts";

/** Fixed vault key shared by the portal and the daemon (32 bytes, base64). */
export const E2E_VAULT_ENCRYPTION_KEY = "wXZDl3NyYqr9dLx25j2OqQud+vs9pxTtbd6YDWUbweQ=";
/** Fixed Canvas OAuth client credentials accepted by the fake. */
export const E2E_CANVAS_CLIENT_ID = "e2e-portal-client";
export const E2E_CANVAS_CLIENT_SECRET = "e2e-portal-client-secret";
export const E2E_KB_EMBEDDING_MODEL_ID = "e2e-embedding-model";
export const E2E_KB_SUMMARY_MODEL_ID = "e2e-summary-model";
/** The portal's LTI 1.3 developer key as registered on the fake Canvas. */
export const E2E_PORTAL_LTI_CLIENT_ID = "e2e-portal-lti-client";
/** Fixed LTI OIDC state secret (32 bytes, base64). */
const E2E_LTI_STATE_SECRET = "R9zXv0mQ2wKd8lPj4uNtYb7sHf3cEa5oG1iM6kTqZwU=";

/**
 * The portal tool keypair, generated once per run and shared by every portal
 * instance (stable across restarts so a relaunch keeps verifying).
 */
let portalLtiKeyCache: string | undefined;

function portalLtiPrivateKeyBase64(): string {
  portalLtiKeyCache ??= (() => {
    const { privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    return Buffer.from(privateKey).toString("base64");
  })();
  return portalLtiKeyCache;
}

/** The fake Canvas LTI developer key pointing at the portal's fixed port. */
export function fakeCanvasLtiOptions(
  config: Pick<E2eConfig, "portalOrigin" | "portalBasePath">,
): FakeCanvasLtiOptions {
  return {
    clientId: E2E_PORTAL_LTI_CLIENT_ID,
    loginInitiationUrl: portalUrl(config, "/api/lti/login"),
    targetLinkUri: portalUrl(config, "/courses"),
  };
}

type PortalEnvOverrides = Record<string, string | undefined>;

/** Drop undefined entries so they never reach a child process or a container. */
export function cleanEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const cleaned: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) cleaned[key] = value;
  }
  return cleaned;
}

function portalAppDir(config: E2eConfig): string {
  return path.join(config.repoRoot, "apps", "provisioning-web");
}

/** Portal env shared by source and image modes. */
export function portalAppEnv(
  config: Pick<E2eConfig, "provisioningDbUrl" | "canvasBaseUrl">,
  overrides: PortalEnvOverrides,
  port: number,
): NodeJS.ProcessEnv {
  const origin = `http://127.0.0.1:${port}`;
  return {
    DATABASE_URL: config.provisioningDbUrl,
    APP_PUBLIC_ORIGIN: origin,
    VAULT_ENCRYPTION_KEY: E2E_VAULT_ENCRYPTION_KEY,
    CANVAS_BASE_URL: config.canvasBaseUrl,
    CANVAS_CLIENT_ID: E2E_CANVAS_CLIENT_ID,
    CANVAS_CLIENT_SECRET: E2E_CANVAS_CLIENT_SECRET,
    CANVAS_OAUTH_REDIRECT_URI: "",
    CANVAS_LTI_ISS: config.canvasBaseUrl,
    CANVAS_LTI_CLIENT_ID: E2E_PORTAL_LTI_CLIENT_ID,
    CANVAS_LTI_STATE_SECRET: E2E_LTI_STATE_SECRET,
    CANVAS_LTI_PRIVATE_KEY: portalLtiPrivateKeyBase64(),
    // The optional platform endpoint overrides fall back to the issuer, but a
    // developer's apps/provisioning-web/.env can set them to the real Canvas;
    // pin them to the fake so the dev server cannot dial out.
    CANVAS_LTI_AUTH_URL: `${config.canvasBaseUrl}/api/lti/authorize_redirect`,
    CANVAS_LTI_TOKEN_URL: `${config.canvasBaseUrl}/login/oauth2/token`,
    CANVAS_LTI_JWKS_URL: `${config.canvasBaseUrl}/api/lti/security/jwks`,
    CANVAS_LTI_FRAME_ANCESTORS: config.canvasBaseUrl,
    // Pin the dev cookie so a local .env cannot force SameSite=None over http.
    SESSION_COOKIE_SAMESITE: "Lax",
    PORT: String(port),
    ...overrides,
  };
}

export function buildPortalEnv(
  config: E2eConfig,
  overrides: PortalEnvOverrides,
  port: number,
): NodeJS.ProcessEnv {
  return cleanEnv({
    ...process.env,
    // Image builds bake the base path at build time; source mode reads it here.
    APP_BASE_PATH: config.portalBasePath || "/",
    ...portalAppEnv(config, overrides, port),
  });
}

/**
 * Start the provisioning portal against the e2e provisioning database and the
 * fake Canvas. Source mode boots `pnpm dev`; image mode runs the portal image.
 */
export async function startPortal(
  config: E2eConfig,
  overrides: PortalEnvOverrides = {},
  port: number = config.portalPort,
): Promise<ProcessHandle> {
  await ensurePortAvailable(port);
  const handle =
    config.appMode === "image"
      ? await startContainerRun(config, {
          name: `portal-${port}`,
          image: config.portalImage,
          env: portalAppEnv(config, overrides, port),
          logDir: config.logDir,
        })
      : startProcess(`portal-${port}`, "pnpm", ["dev", "--port", String(port)], {
          cwd: portalAppDir(config),
          env: buildPortalEnv(config, overrides, port),
          logDir: config.logDir,
        });
  await waitForUrl(
    `http://127.0.0.1:${port}${portalPath(config, "/")}`,
    120_000,
    "portal dev server",
  );
  return handle;
}
