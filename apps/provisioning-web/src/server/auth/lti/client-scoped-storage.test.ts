// @vitest-environment node
import { MemoryStorage } from "@lti-tool/memory";
import { describe, expect, it } from "vitest";
import { withClientScopedLaunchConfig } from "./client-scoped-storage";

const ISS = "https://canvas.test";
const CLIENT_ID = "10000000000001";
const JWKS_URL = "https://canvas.test/api/lti/security/jwks";

async function registerClient(inner: MemoryStorage) {
  return inner.addClient({
    name: "Canvas Test",
    iss: ISS,
    clientId: CLIENT_ID,
    authUrl: "https://canvas.test/api/lti/authorize",
    tokenUrl: "https://canvas.test/login/oauth2/token",
    jwksUrl: JWKS_URL,
  });
}

describe("withClientScopedLaunchConfig", () => {
  it("resolves the launch config from the registered client without a deployment row", async () => {
    const inner = new MemoryStorage();
    const internalClientId = await registerClient(inner);
    const storage = withClientScopedLaunchConfig(inner);

    const launchConfig = await storage.getLaunchConfig(ISS, CLIENT_ID, "1:abc123");

    expect(launchConfig).toEqual({
      iss: ISS,
      clientId: CLIENT_ID,
      deploymentId: "1:abc123",
      authUrl: "https://canvas.test/api/lti/authorize",
      tokenUrl: "https://canvas.test/login/oauth2/token",
      jwksUrl: JWKS_URL,
    });
    expect(await inner.listDeployments(internalClientId)).toHaveLength(0);
  });

  it("returns undefined for an unregistered platform", async () => {
    const storage = withClientScopedLaunchConfig(new MemoryStorage());

    expect(await storage.getLaunchConfig(ISS, CLIENT_ID, "1:abc123")).toBeUndefined();
  });

  it("delegates other storage methods to the wrapped adapter", async () => {
    const storage = withClientScopedLaunchConfig(new MemoryStorage());

    await storage.storeNonce("nonce-1", new Date(Date.now() + 60_000));

    expect(await storage.validateNonce("nonce-1")).toBe(true);
  });
});
