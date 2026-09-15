// @vitest-environment node
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { LTITool } from "@lti-tool/core";
import { MemoryStorage } from "@lti-tool/memory";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { withClientScopedLaunchConfig } from "./client-scoped-storage";
import type { LtiPortalConfig } from "./config";
import {
  completeCanvasLaunch,
  ensureDeployment,
  type LtiRuntime,
  MAX_AUTO_CAPTURED_DEPLOYMENTS,
  MISSING_DEPLOYMENT_SENTINEL,
  startCanvasLogin,
} from "./launch-flow";

const CLIENT_ID = "10000000000001";
const ISSUER = "https://canvas.test";
const DEPLOYMENT_ID = "1:abc123";
const TARGET_LINK_URI = "https://portal.test/courses";
const LAUNCH_URL = "https://portal.test/api/lti/launch";

let platformKeys: CryptoKeyPair;
let server: ReturnType<typeof createServer>;
let jwksUrl: string;
let storage: MemoryStorage;
let runtime: LtiRuntime;
let config: LtiPortalConfig;

async function signInAsPlatform(nonce: string, deploymentId = DEPLOYMENT_ID) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    iss: ISSUER,
    aud: CLIENT_ID,
    sub: "5f6a9c1e-3a55-4a52-9e0f-4a4b4c4d4e4f",
    exp: now + 300,
    iat: now,
    nonce,
    name: "Wang Ming",
    email: "wangming@sjtu.edu.cn",
    "https://purl.imsglobal.org/spec/lti/claim/message_type": "LtiResourceLinkRequest",
    "https://purl.imsglobal.org/spec/lti/claim/version": "1.3.0",
    "https://purl.imsglobal.org/spec/lti/claim/deployment_id": deploymentId,
    "https://purl.imsglobal.org/spec/lti/claim/target_link_uri": TARGET_LINK_URI,
  })
    .setProtectedHeader({ alg: "RS256", kid: "canvas-key-1" })
    .sign(platformKeys.privateKey);
}

function loginParams(overrides?: Partial<Parameters<typeof startCanvasLogin>[1]>) {
  return {
    iss: ISSUER,
    clientId: CLIENT_ID,
    loginHint: "opaque-login-hint",
    targetLinkUri: TARGET_LINK_URI,
    ltiMessageHint: "message-hint-xyz",
    deploymentId: DEPLOYMENT_ID,
    ...overrides,
  };
}

beforeEach(async () => {
  platformKeys = await generateKeyPair("RS256");
  const platformJwk = {
    ...(await exportJWK(platformKeys.publicKey)),
    kid: "canvas-key-1",
    alg: "RS256",
    use: "sig",
  };
  server = createServer((req, res) => {
    if (req.url === "/api/lti/security/jwks") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ keys: [platformJwk] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  jwksUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/lti/security/jwks`;

  config = {
    iss: ISSUER,
    clientId: CLIENT_ID,
    stateSecret: randomBytes(32),
    privateKeyPem: "unused-in-flow-tests",
    authUrl: "https://canvas.test/api/lti/authorize_redirect",
    tokenUrl: "https://canvas.test/login/oauth2/token",
    jwksUrl,
    launchUrl: LAUNCH_URL,
  };
  storage = new MemoryStorage();
  const runtimeStorage = withClientScopedLaunchConfig(storage);
  const tool = new LTITool({
    stateSecret: config.stateSecret,
    keyPair: await generateKeyPair("RS256"),
    storage: runtimeStorage,
  });
  const internalClientId = await tool.addClient({
    name: "Canvas Test",
    iss: ISSUER,
    clientId: CLIENT_ID,
    authUrl: "https://canvas.test/api/lti/authorize",
    tokenUrl: "https://canvas.test/login/oauth2/token",
    jwksUrl,
  });
  runtime = { tool, storage: runtimeStorage, internalClientId, config };
});

afterEach(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});

describe("startCanvasLogin", () => {
  it("returns the platform authorization URL without registering a deployment", async () => {
    const authUrl = new URL(await startCanvasLogin(runtime, loginParams()));

    expect(`${authUrl.origin}${authUrl.pathname}`).toBe("https://canvas.test/api/lti/authorize");
    expect(authUrl.searchParams.get("lti_deployment_id")).toBe(DEPLOYMENT_ID);
    expect(await storage.listDeployments(runtime.internalClientId)).toHaveLength(0);
  });

  it("uses the sentinel when Canvas sends no deployment field (pre-2023-03)", async () => {
    const authUrl = new URL(await startCanvasLogin(runtime, loginParams({ deploymentId: null })));

    expect(authUrl.searchParams.get("lti_deployment_id")).toBe(MISSING_DEPLOYMENT_SENTINEL);
    expect(await storage.listDeployments(runtime.internalClientId)).toHaveLength(0);
  });

  it("completes a launch on the sentinel path when the token carries the real deployment", async () => {
    // Old Canvas: login had no deployment field, but the id_token claim is
    // always present (derived, never nil). The launch config resolves by client,
    // so verification does not depend on the sentinel row.
    const authUrl = new URL(await startCanvasLogin(runtime, loginParams({ deploymentId: null })));
    const nonce = authUrl.searchParams.get("nonce") ?? "";
    const state = authUrl.searchParams.get("state") ?? "";
    const idToken = await signInAsPlatform(nonce);

    const payload = await completeCanvasLaunch(runtime, idToken, state);

    expect(payload.email).toBe("wangming@sjtu.edu.cn");
    const deployments = await storage.listDeployments(runtime.internalClientId);
    expect(deployments.map((d) => d.deploymentId)).toContain(DEPLOYMENT_ID);
  });

  it("rejects a login from an issuer or client_id that is not the pinned platform", async () => {
    await expect(
      startCanvasLogin(runtime, loginParams({ iss: "https://evil.test" })),
    ).rejects.toThrow(/does not match the configured Canvas platform/i);
    await expect(
      startCanvasLogin(runtime, loginParams({ clientId: "10000000000009" })),
    ).rejects.toThrow(/does not match the configured Canvas platform/i);
  });

  it("surfaces library validation failures as 400 flow errors", async () => {
    await expect(startCanvasLogin(runtime, loginParams({ loginHint: "" }))).rejects.toMatchObject({
      name: "LtiFlowError",
      status: 400,
    });
  });
});

describe("completeCanvasLaunch", () => {
  it("verifies a platform-signed id_token end to end", async () => {
    const authUrl = new URL(await startCanvasLogin(runtime, loginParams()));
    const nonce = authUrl.searchParams.get("nonce") ?? "";
    const state = authUrl.searchParams.get("state") ?? "";

    const payload = await completeCanvasLaunch(runtime, await signInAsPlatform(nonce), state);

    expect(payload.sub).toBe("5f6a9c1e-3a55-4a52-9e0f-4a4b4c4d4e4f");
  });

  it("rejects a token whose deployment claim is the reserved default", async () => {
    const authUrl = new URL(await startCanvasLogin(runtime, loginParams()));
    const nonce = authUrl.searchParams.get("nonce") ?? "";
    const state = authUrl.searchParams.get("state") ?? "";
    const idToken = await signInAsPlatform(nonce, "default");

    await expect(completeCanvasLaunch(runtime, idToken, state)).rejects.toMatchObject({
      name: "LtiFlowError",
      status: 400,
    });
    const deployments = await storage.listDeployments(runtime.internalClientId);
    expect(deployments.map((d) => d.deploymentId)).not.toContain("default");
  });

  it("rejects a token without a deployment claim", async () => {
    const authUrl = new URL(await startCanvasLogin(runtime, loginParams()));
    const state = authUrl.searchParams.get("state") ?? "";
    const now = Math.floor(Date.now() / 1000);
    const idToken = await new SignJWT({
      iss: ISSUER,
      aud: CLIENT_ID,
      sub: "5f6a9c1e-3a55-4a52-9e0f-4a4b4c4d4e4f",
      exp: now + 300,
      iat: now,
      nonce: authUrl.searchParams.get("nonce") ?? "",
    })
      .setProtectedHeader({ alg: "RS256", kid: "canvas-key-1" })
      .sign(platformKeys.privateKey);

    await expect(completeCanvasLaunch(runtime, idToken, state)).rejects.toMatchObject({
      name: "LtiFlowError",
      status: 400,
    });
  });

  it("rejects an oversized deployment claim without registering it", async () => {
    const authUrl = new URL(await startCanvasLogin(runtime, loginParams()));
    const nonce = authUrl.searchParams.get("nonce") ?? "";
    const state = authUrl.searchParams.get("state") ?? "";
    const idToken = await signInAsPlatform(nonce, "x".repeat(200));

    await expect(completeCanvasLaunch(runtime, idToken, state)).rejects.toMatchObject({
      name: "LtiFlowError",
      status: 400,
    });
    const deployments = await storage.listDeployments(runtime.internalClientId);
    expect(deployments.map((d) => d.deploymentId)).not.toContain("x".repeat(200));
  });

  it("rejects a tampered id_token", async () => {
    const authUrl = new URL(await startCanvasLogin(runtime, loginParams()));
    const nonce = authUrl.searchParams.get("nonce") ?? "";
    const state = authUrl.searchParams.get("state") ?? "";
    const idToken = await signInAsPlatform(nonce, DEPLOYMENT_ID);

    const [header, payload, signature] = idToken.split(".");
    const tampered = `${header}.${btoa(
      atob(payload.replaceAll("-", "+").replaceAll("_", "/")).replace(
        "LtiResourceLinkRequest",
        "LtiDeepLinkingRequest",
      ),
    )
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "")}.${signature}`;

    await expect(completeCanvasLaunch(runtime, tampered, state)).rejects.toMatchObject({
      name: "LtiFlowError",
      status: 400,
    });
    // A launch that fails verification must not write a deployment row.
    expect(await storage.listDeployments(runtime.internalClientId)).toHaveLength(0);
  });
});

describe("ensureDeployment", () => {
  it("is idempotent for an already-captured deployment", async () => {
    expect(await ensureDeployment(runtime, DEPLOYMENT_ID)).toBe("registered");
    expect(await ensureDeployment(runtime, DEPLOYMENT_ID)).toBe("existing");
    const deployments = await storage.listDeployments(runtime.internalClientId);
    expect(deployments.filter((d) => d.deploymentId === DEPLOYMENT_ID)).toHaveLength(1);
  });

  it("refuses to register the reserved default deployment", async () => {
    await expect(ensureDeployment(runtime, "default")).rejects.toMatchObject({
      name: "LtiFlowError",
      status: 400,
    });
  });

  it("rejects a deployment id outside the accepted format without inserting", async () => {
    await expect(ensureDeployment(runtime, "not a valid id!")).rejects.toMatchObject({
      name: "LtiFlowError",
      status: 400,
    });
    await expect(ensureDeployment(runtime, "a".repeat(65))).rejects.toMatchObject({
      name: "LtiFlowError",
      status: 400,
    });
    expect(await storage.listDeployments(runtime.internalClientId)).toHaveLength(0);
  });

  it("caps auto-captured deployments", async () => {
    for (let i = 0; i < MAX_AUTO_CAPTURED_DEPLOYMENTS; i += 1) {
      await ensureDeployment(runtime, `dep-${i}`);
    }

    await expect(ensureDeployment(runtime, "one-too-many")).rejects.toMatchObject({
      name: "LtiFlowError",
      status: 500,
    });
    expect(await storage.listDeployments(runtime.internalClientId)).toHaveLength(
      MAX_AUTO_CAPTURED_DEPLOYMENTS,
    );
  });
});
