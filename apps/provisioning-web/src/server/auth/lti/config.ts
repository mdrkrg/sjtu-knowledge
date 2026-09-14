import { configuredOrigin } from "@/server/auth/origin";

/**
 * Environment-driven configuration for the provisioning portal's own LTI 1.3
 * tool. The portal is the tool side; the pinned Canvas instance is
 * the platform. All values are required unless marked optional.
 */

export interface LtiPortalConfig {
  /** Canvas issuer (must match Canvas `security.yml` lti_iss exactly). */
  iss: string;
  /** The LTI 1.3 Developer Key client_id issued to the portal. */
  clientId: string;
  /** HS256 secret for OIDC state JWTs (>= 32 bytes). */
  stateSecret: Uint8Array;
  /** RSA private key (PKCS#8 PEM) for the tool JWKS. */
  privateKeyPem: string;
  /** Platform authorization endpoint (Canvas authorize_redirect). */
  authUrl: string;
  /** Platform OAuth token endpoint; required by the library schema, unused by us. */
  tokenUrl: string;
  /** Platform JWKS endpoint for id_token signature verification. */
  jwksUrl: string;
  /** Our launch URL (redirect_uri); derived from APP_PUBLIC_ORIGIN. */
  launchUrl: string;
}

const STATE_SECRET_MIN_BYTES = 32;
const REQUIRED_ENV_VARS = [
  "CANVAS_LTI_ISS",
  "CANVAS_LTI_CLIENT_ID",
  "CANVAS_LTI_STATE_SECRET",
  "CANVAS_LTI_PRIVATE_KEY",
] as const;

/**
 * Whether the LTI entry path is configured at all. Unset env vars disable the
 * login/launch routes (404) rather than erroring, mirroring how apps/web
 * gates its handoff path on LTI_HANDOFF_SHARED_SECRET.
 */
export function isLtiConfigured(): boolean {
  return REQUIRED_ENV_VARS.every((name) => (process.env[name] ?? "").trim() !== "");
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(`${name} is required`);
  }
  return value.trim();
}

function parseIssuer(raw: string, name: string): URL {
  const url = new URL(raw);
  if (url.pathname !== "/" || url.search || url.hash) {
    throw new Error(`${name} must be an origin`);
  }
  if (
    url.protocol !== "https:" &&
    !(process.env.NODE_ENV !== "production" && url.protocol === "http:")
  ) {
    throw new Error(`${name} must use HTTPS`);
  }
  return url;
}

function platformEndpoint(issuer: URL, path: string): string {
  return new URL(path, issuer).href;
}

/**
 * Accept a base64-encoded PKCS#8 PEM (recommended: single-line env value) or a
 * raw PEM as a convenience for local development.
 */
function parsePrivateKeyPem(raw: string): string {
  if (raw.startsWith("-----BEGIN")) return raw;
  const decoded = Buffer.from(raw, "base64").toString("utf8");
  if (decoded.startsWith("-----BEGIN")) return decoded;
  throw new Error("CANVAS_LTI_PRIVATE_KEY must be a base64-encoded PKCS#8 PEM private key");
}

function parseStateSecret(raw: string): Uint8Array {
  const bytes = Buffer.from(raw, "base64");
  if (bytes.byteLength < STATE_SECRET_MIN_BYTES) {
    throw new Error(
      `CANVAS_LTI_STATE_SECRET must decode to at least ${STATE_SECRET_MIN_BYTES} bytes (got ${bytes.byteLength})`,
    );
  }
  return new Uint8Array(bytes);
}

export function loadLtiPortalConfig(): LtiPortalConfig {
  const iss = parseIssuer(requireEnv("CANVAS_LTI_ISS"), "CANVAS_LTI_ISS");
  const launchUrl = new URL("/api/lti/launch", configuredOrigin()).href;
  return {
    iss: iss.href.replace(/\/$/, ""),
    clientId: requireEnv("CANVAS_LTI_CLIENT_ID"),
    stateSecret: parseStateSecret(requireEnv("CANVAS_LTI_STATE_SECRET")),
    privateKeyPem: parsePrivateKeyPem(requireEnv("CANVAS_LTI_PRIVATE_KEY")),
    authUrl:
      process.env.CANVAS_LTI_AUTH_URL?.trim() ||
      platformEndpoint(iss, "/api/lti/authorize_redirect"),
    tokenUrl:
      process.env.CANVAS_LTI_TOKEN_URL?.trim() || platformEndpoint(iss, "/login/oauth2/token"),
    jwksUrl:
      process.env.CANVAS_LTI_JWKS_URL?.trim() || platformEndpoint(iss, "/api/lti/security/jwks"),
    launchUrl,
  };
}

/**
 * CSP frame-ancestors directive value for Canvas embedding. Defaults to the
 * configured platform origin; CANVAS_LTI_FRAME_ANCESTORS overrides with an
 * explicit source list (e.g. additional Canvas origins or 'self'). Returns
 * null when the LTI path is disabled or its env vars are malformed, leaving
 * responses without the header - this runs in the response middleware, so it
 * must never take the whole app down; the LTI routes surface configuration
 * errors as a localized 500 instead.
 */
export function frameAncestorsDirective(): string | null {
  if (!isLtiConfigured()) return null;
  const override = process.env.CANVAS_LTI_FRAME_ANCESTORS?.trim();
  if (override) return override;
  try {
    return parseIssuer(requireEnv("CANVAS_LTI_ISS"), "CANVAS_LTI_ISS").origin;
  } catch {
    return null;
  }
}
