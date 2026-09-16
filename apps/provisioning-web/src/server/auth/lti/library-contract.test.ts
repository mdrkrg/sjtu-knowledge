// @vitest-environment node
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { LTITool } from "@lti-tool/core";
import { MemoryStorage } from "@lti-tool/memory";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CLIENT_ID = "10000000000001";
const ISSUER = "https://canvas.test";
const DEPLOYMENT_ID = "1:abc123";
const LAUNCH_URL = "https://portal.test/api/lti/launch";
const TARGET_LINK_URI = "https://portal.test/courses";

let platformKeys: CryptoKeyPair;
let platformJwk: Record<string, unknown>;
let server: ReturnType<typeof createServer>;
let jwksUrl: string;
let ltiTool: LTITool;

async function initiateLogin() {
  const authUrl = await ltiTool.handleLogin({
    client_id: CLIENT_ID,
    iss: ISSUER,
    launchUrl: LAUNCH_URL,
    login_hint: "opaque-login-hint",
    target_link_uri: TARGET_LINK_URI,
    lti_deployment_id: DEPLOYMENT_ID,
    lti_message_hint: "message-hint-xyz",
  });
  return new URL(authUrl);
}

async function signPlatformIdToken(nonce: string, overrides?: Record<string, unknown>) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    iss: ISSUER,
    aud: CLIENT_ID,
    sub: "5f6a9c1e-3a55-4a52-9e0f-4a4b4c4d4e4f",
    exp: now + 300,
    iat: now,
    nonce,
    given_name: "Ming",
    family_name: "Wang",
    name: "Wang Ming",
    email: "wangming@sjtu.edu.cn",
    "https://purl.imsglobal.org/spec/lti/claim/message_type": "LtiResourceLinkRequest",
    "https://purl.imsglobal.org/spec/lti/claim/version": "1.3.0",
    "https://purl.imsglobal.org/spec/lti/claim/deployment_id": DEPLOYMENT_ID,
    "https://purl.imsglobal.org/spec/lti/claim/target_link_uri": TARGET_LINK_URI,
    "https://purl.imsglobal.org/spec/lti/claim/roles": [
      "http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor",
    ],
    "https://purl.imsglobal.org/spec/lti/claim/context": {
      id: "opaque-context-id",
      label: "CS101",
      title: "计算机科学导论",
    },
    "https://purl.imsglobal.org/spec/lti/claim/custom": { sis_user_id: "20260001" },
    ...overrides,
  })
    .setProtectedHeader({ alg: "RS256", kid: "canvas-key-1" })
    .sign(platformKeys.privateKey);
}

beforeEach(async () => {
  platformKeys = await generateKeyPair("RS256");
  platformJwk = {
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

  const toolKeys = await generateKeyPair("RS256");
  ltiTool = new LTITool({
    stateSecret: randomBytes(32),
    keyPair: toolKeys,
    storage: new MemoryStorage(),
  });
  const internalClientId = await ltiTool.addClient({
    name: "Canvas Test",
    iss: ISSUER,
    clientId: CLIENT_ID,
    authUrl: "https://canvas.test/api/lti/authorize",
    tokenUrl: "https://canvas.test/login/oauth2/token",
    jwksUrl,
  });
  await ltiTool.addDeployment(internalClientId, { deploymentId: DEPLOYMENT_ID, name: "root" });
});

afterEach(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});

describe("@lti-tool/core verification", () => {
  it("builds a Canvas-shaped OIDC authorization request on login initiation", async () => {
    const authUrl = await initiateLogin();

    expect(`${authUrl.origin}${authUrl.pathname}`).toBe("https://canvas.test/api/lti/authorize");
    expect(authUrl.searchParams.get("scope")).toBe("openid");
    expect(authUrl.searchParams.get("response_type")).toBe("id_token");
    expect(authUrl.searchParams.get("response_mode")).toBe("form_post");
    expect(authUrl.searchParams.get("prompt")).toBe("none");
    expect(authUrl.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(authUrl.searchParams.get("redirect_uri")).toBe(LAUNCH_URL);
    expect(authUrl.searchParams.get("login_hint")).toBe("opaque-login-hint");
    expect(authUrl.searchParams.get("lti_message_hint")).toBe("message-hint-xyz");
    expect(authUrl.searchParams.get("lti_deployment_id")).toBe(DEPLOYMENT_ID);
    expect(authUrl.searchParams.get("state")).toBeTruthy();
    expect(authUrl.searchParams.get("nonce")).toBeTruthy();
  });

  it("verifies an id_token that omits privacy claims (patched schema)", async () => {
    // Canvas drops the whole family_name claim when the user's last name is
    // empty (verified against two real instances); the pnpm patch relaxes the
    // library's required privacy claims to optional.
    const authUrl = await initiateLogin();
    const nonce = authUrl.searchParams.get("nonce") ?? "";
    const state = authUrl.searchParams.get("state") ?? "";
    const idToken = await signPlatformIdToken(nonce, { family_name: undefined });

    const payload = await ltiTool.verifyLaunch(idToken, state);

    expect(payload.family_name).toBeUndefined();
    expect(payload.name).toBe("Wang Ming");
  });

  it("coerces non-string custom claim values to strings (patched schema)", async () => {
    // Canvas instances older than the 2024-01 numeric-to-string fix emit
    // $Canvas.user.id substitutions as JSON numbers (and boolean expansions as
    // booleans); the pnpm patch coerces them so launch verification passes.
    // Explicit nulls must keep failing, they mean the user lacks the SIS id.
    const authUrl = await initiateLogin();
    const nonce = authUrl.searchParams.get("nonce") ?? "";
    const state = authUrl.searchParams.get("state") ?? "";
    const idToken = await signPlatformIdToken(nonce, {
      "https://purl.imsglobal.org/spec/lti/claim/custom": {
        user_id: 420000000000042,
        sis_user_id: "20260001",
        show_gradebook: true,
      },
    });

    const payload = await ltiTool.verifyLaunch(idToken, state);

    expect(payload["https://purl.imsglobal.org/spec/lti/claim/custom"]).toEqual({
      user_id: "420000000000042",
      sis_user_id: "20260001",
      show_gradebook: "true",
    });
  });

  it("rejects an id_token carrying an untrusted extra audience", async () => {
    const authUrl = await initiateLogin();
    const nonce = authUrl.searchParams.get("nonce") ?? "";
    const state = authUrl.searchParams.get("state") ?? "";
    const idToken = await signPlatformIdToken(nonce, {
      aud: [CLIENT_ID, "https://other-service.test"],
    });

    await expect(ltiTool.verifyLaunch(idToken, state)).rejects.toThrow(/Untrusted audience/i);
  });

  it("reports null SIS claims in a form the error page can parse", async () => {
    // Canvas sends an explicit null for SIS ids the user lacks, and null fails
    // the library's `.optional()` claim schemas. The message must keep the
    // claim paths and the Zod issue array so http.ts can name the fields.
    const authUrl = await initiateLogin();
    const nonce = authUrl.searchParams.get("nonce") ?? "";
    const state = authUrl.searchParams.get("state") ?? "";
    const idToken = await signPlatformIdToken(nonce, {
      "https://purl.imsglobal.org/spec/lti/claim/custom": { sis_user_id: null },
      "https://purl.imsglobal.org/spec/lti/claim/lis": { person_sourcedid: null },
    });

    const failure = await ltiTool.verifyLaunch(idToken, state).then(
      () => null,
      (error: unknown) => error as Error,
    );

    expect(failure?.message).toContain("received null");
    expect(failure?.message).toContain("person_sourcedid");
    expect(failure?.message).toContain("sis_user_id");
  });
});
