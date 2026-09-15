import type { LTI13JwtPayload, LTIStorage, LTITool } from "@lti-tool/core";
import { decodeJwt } from "jose";
import type { LtiPortalConfig } from "./config";

/**
 * OIDC third-party-initiated login and launch verification for the portal's
 * own LTI 1.3 tool (ADR 0004). Pure orchestration over an injected runtime so
 * the flow is unit-testable with in-memory storage.
 */

/** Canvas builds before 2023-03-20 send no deployment field at login. */
export const MISSING_DEPLOYMENT_SENTINEL = "login-no-deployment";

/**
 * The postgres adapter's getLaunchConfig falls back to a deployment with this
 * id when the requested one is missing; registering it would wildcard every
 * launch, so it is rejected outright.
 */
export const RESERVED_DEFAULT_DEPLOYMENT_ID = "default";

const DEPLOYMENT_CLAIM = "https://purl.imsglobal.org/spec/lti/claim/deployment_id";
const CUSTOM_CLAIM = "https://purl.imsglobal.org/spec/lti/claim/custom";
const AUTO_CAPTURED_DEPLOYMENT_NAME = "auto-captured";

/**
 * Deployment ids must fit this pattern: Canvas ids (installation:deployment),
 * UUIDs, and the login sentinel all do. The bound keeps unauthenticated
 * traffic from stuffing arbitrarily large ids into the deployments table.
 */
const DEPLOYMENT_ID_PATTERN = /^[A-Za-z0-9:_-]{1,64}$/;
/**
 * Cap on auto-captured deployments for the pinned platform. The legitimate
 * count is 1-2 (the login sentinel plus the real deployment); reaching the
 * cap means someone is spamming the entry routes and new launches fail
 * loudly with a 500 until the rows are cleaned up.
 */
export const MAX_AUTO_CAPTURED_DEPLOYMENTS = 32;

/** Canvas user id injected via the custom field $Canvas.user.id. */
const CUSTOM_CANVAS_USER_ID = "user_id";
/** SIS user id (jAccount) injected via the custom field $Canvas.user.sisSourceId. */
const CUSTOM_SIS_USER_ID = "sis_user_id";

export interface LtiRuntime {
  tool: LTITool;
  storage: LTIStorage;
  /** Internal client row id from the storage adapter, not the LMS client_id. */
  internalClientId: string;
  config: LtiPortalConfig;
}

export class LtiFlowError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 500,
  ) {
    super(message);
    this.name = "LtiFlowError";
  }
}

export interface CanvasLoginParams {
  iss: string;
  clientId: string;
  loginHint: string;
  targetLinkUri: string;
  ltiMessageHint?: string;
  /** Value of lti_deployment_id or the legacy deployment_id field; null when absent. */
  deploymentId: string | null;
}

export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "23505"
  );
}

/**
 * Idempotently register a platform deployment row so the library's launch
 * config lookup succeeds. v1 has no allowlist: iss and client_id are pinned in
 * config, and every signature-verified launch is accepted. The
 * row must exist before any getLaunchConfig query for its id, or the adapter
 * caches the miss for 15 minutes. Both entry routes register the deployment
 * before the launch is signature-verified, so the id pattern and the
 * per-client cap bound the unauthenticated insert surface.
 */
export async function ensureDeployment(
  runtime: LtiRuntime,
  deploymentId: string,
): Promise<"registered" | "existing"> {
  if (deploymentId === RESERVED_DEFAULT_DEPLOYMENT_ID) {
    throw new LtiFlowError(`deployment id "${deploymentId}" is reserved`, 400);
  }
  if (!DEPLOYMENT_ID_PATTERN.test(deploymentId)) {
    throw new LtiFlowError("deployment id must be 1-64 characters from [A-Za-z0-9:_-]", 400);
  }
  const known = await runtime.storage.listDeployments(runtime.internalClientId);
  if (known.some((deployment) => deployment.deploymentId === deploymentId)) return "existing";
  if (known.length >= MAX_AUTO_CAPTURED_DEPLOYMENTS) {
    throw new LtiFlowError("too many auto-captured LTI deployments", 500);
  }
  try {
    await runtime.storage.addDeployment(runtime.internalClientId, {
      deploymentId,
      name: AUTO_CAPTURED_DEPLOYMENT_NAME,
    });
    return "registered";
  } catch (error) {
    // A concurrent launch captured the same deployment first.
    if (isUniqueViolation(error)) return "existing";
    throw new LtiFlowError("failed to register the LTI deployment", 500);
  }
}

/**
 * Handle an OIDC login initiation from Canvas and return the platform
 * authorization URL the browser should be redirected to.
 */
export async function startCanvasLogin(
  runtime: LtiRuntime,
  params: CanvasLoginParams,
): Promise<string> {
  const { config } = runtime;
  if (params.iss !== config.iss || params.clientId !== config.clientId) {
    throw new LtiFlowError(
      "issuer or client_id does not match the configured Canvas platform",
      400,
    );
  }
  const deploymentId = params.deploymentId ?? MISSING_DEPLOYMENT_SENTINEL;
  await ensureDeployment(runtime, deploymentId);
  try {
    return await runtime.tool.handleLogin({
      iss: params.iss,
      client_id: params.clientId,
      launchUrl: config.launchUrl,
      login_hint: params.loginHint,
      target_link_uri: params.targetLinkUri,
      lti_deployment_id: deploymentId,
      lti_message_hint: params.ltiMessageHint,
    });
  } catch (error) {
    throw new LtiFlowError(error instanceof Error ? error.message : "login initiation failed", 400);
  }
}

/**
 * Pre-register the deployment from the (still unverified) id_token claim, then
 * verify signature, state, nonce, and claims. The pre-registration ordering is
 * load-bearing: verifyLaunch resolves the platform JWKS through the stored
 * client row for the token's deployment.
 */
export async function completeCanvasLaunch(
  runtime: LtiRuntime,
  idToken: string,
  state: string,
): Promise<LTI13JwtPayload> {
  if (!idToken || !state) {
    throw new LtiFlowError("missing id_token or state", 400);
  }
  let unverified: Record<string, unknown>;
  try {
    unverified = decodeJwt(idToken) as Record<string, unknown>;
  } catch {
    throw new LtiFlowError("id_token is not a valid JWT", 400);
  }
  const deploymentId = unverified[DEPLOYMENT_CLAIM];
  if (typeof deploymentId !== "string" || deploymentId === "") {
    throw new LtiFlowError("id_token is missing the deployment_id claim", 400);
  }
  await ensureDeployment(runtime, deploymentId);
  try {
    return await runtime.tool.verifyLaunch(idToken, state);
  } catch (error) {
    throw new LtiFlowError(
      error instanceof Error ? error.message : "launch verification failed",
      400,
    );
  }
}

export interface PortalLtiIdentity {
  /** Numeric Canvas user id; falls back to the LTI sub when the custom field is absent. */
  canvasUserId: string;
  email: string;
  displayName: string;
  sisUserId: string | null;
  ltiSub: string;
}

/**
 * Map a verified launch payload onto the portal session identity. The email
 * claim is the v1 authorization key: a launch without it cannot
 * reach the course center and lands on a failure page instead.
 */
export function portalIdentityFromLaunch(payload: LTI13JwtPayload): PortalLtiIdentity {
  const email = payload.email?.trim();
  if (!email) throw new LtiFlowError("launch is missing the email claim", 400);
  const custom = payload[CUSTOM_CLAIM];
  const canvasUserId = custom?.[CUSTOM_CANVAS_USER_ID]?.trim() || payload.sub;
  const displayName = payload.name?.trim() || payload.given_name?.trim() || email;
  const sisUserId = custom?.[CUSTOM_SIS_USER_ID]?.trim() || null;
  return { canvasUserId, email, displayName, sisUserId, ltiSub: payload.sub };
}
