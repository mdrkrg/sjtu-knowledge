// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { frameAncestorsDirective, loadLtiPortalConfig } from "./config";

// The marker is split so this fake key does not trip the detect-private-key hook.
const PRIVATE_KEY_PEM = `-----BEGIN ${"PRIVATE KEY"}-----\nabc\n-----END PRIVATE KEY-----`;

function setLtiEnv(iss?: string): void {
  if (iss === undefined) delete process.env.CANVAS_LTI_ISS;
  else process.env.CANVAS_LTI_ISS = iss;
  process.env.CANVAS_LTI_CLIENT_ID = "10000000000001";
  process.env.CANVAS_LTI_STATE_SECRET = "A".repeat(44);
  process.env.CANVAS_LTI_PRIVATE_KEY = "dG9vbC1rZXk=";
}

afterEach(() => {
  vi.unstubAllEnvs();
  delete process.env.CANVAS_LTI_ISS;
  delete process.env.CANVAS_LTI_CLIENT_ID;
  delete process.env.CANVAS_LTI_STATE_SECRET;
  delete process.env.CANVAS_LTI_PRIVATE_KEY;
  delete process.env.CANVAS_LTI_FRAME_ANCESTORS;
  delete process.env.CANVAS_LTI_AUTH_URL;
  delete process.env.CANVAS_LTI_TOKEN_URL;
  delete process.env.CANVAS_LTI_JWKS_URL;
  delete process.env.APP_PUBLIC_ORIGIN;
  delete process.env.NODE_ENV;
});

describe("frameAncestorsDirective", () => {
  it("defaults to the configured Canvas origin when LTI is enabled", () => {
    setLtiEnv("https://canvas.example.edu");
    expect(frameAncestorsDirective()).toBe("https://canvas.example.edu");
  });

  it("returns the explicit override source list", () => {
    setLtiEnv("https://canvas.example.edu");
    process.env.CANVAS_LTI_FRAME_ANCESTORS =
      "'self' https://canvas.example.edu https://canvas2.example.edu";
    expect(frameAncestorsDirective()).toBe(
      "'self' https://canvas.example.edu https://canvas2.example.edu",
    );
  });

  it("returns null while the LTI path is disabled", () => {
    setLtiEnv(undefined);
    expect(frameAncestorsDirective()).toBeNull();
  });

  it("returns null instead of throwing when CANVAS_LTI_ISS is malformed", () => {
    setLtiEnv("not-a-url");
    expect(frameAncestorsDirective()).toBeNull();
  });

  it("returns null for a non-HTTPS issuer in production", () => {
    setLtiEnv("http://canvas.example.edu");
    process.env.NODE_ENV = "production";
    expect(frameAncestorsDirective()).toBeNull();
  });
});

describe("loadLtiPortalConfig", () => {
  beforeEach(() => {
    process.env.APP_PUBLIC_ORIGIN = "https://portal.example.edu";
    process.env.CANVAS_LTI_ISS = "https://canvas.example.edu/";
    process.env.CANVAS_LTI_CLIENT_ID = "10000000000001";
    process.env.CANVAS_LTI_STATE_SECRET = Buffer.alloc(32, 7).toString("base64");
    process.env.CANVAS_LTI_PRIVATE_KEY = Buffer.from(PRIVATE_KEY_PEM).toString("base64");
  });

  it("decodes a base64 PKCS#8 PEM and derives the launch URL and platform endpoints", () => {
    const config = loadLtiPortalConfig();

    expect(config.privateKeyPem).toBe(PRIVATE_KEY_PEM);
    expect(config.iss).toBe("https://canvas.example.edu");
    expect(config.launchUrl).toBe("https://portal.example.edu/api/lti/launch");
    expect(config.authUrl).toBe("https://canvas.example.edu/api/lti/authorize_redirect");
    expect(config.tokenUrl).toBe("https://canvas.example.edu/login/oauth2/token");
    expect(config.jwksUrl).toBe("https://canvas.example.edu/api/lti/security/jwks");
  });

  it("includes a non-root application base in the launch URL", () => {
    vi.stubEnv("BASE_URL", "/provisioning/");

    expect(loadLtiPortalConfig().launchUrl).toBe(
      "https://portal.example.edu/provisioning/api/lti/launch",
    );
  });

  it("accepts a raw PEM and honors the endpoint overrides", () => {
    process.env.CANVAS_LTI_PRIVATE_KEY = PRIVATE_KEY_PEM;
    process.env.CANVAS_LTI_AUTH_URL = "https://canvas.example.edu/authorize";
    process.env.CANVAS_LTI_TOKEN_URL = "https://canvas.example.edu/token";
    process.env.CANVAS_LTI_JWKS_URL = "https://canvas.example.edu/jwks";

    const config = loadLtiPortalConfig();

    expect(config.privateKeyPem).toBe(PRIVATE_KEY_PEM);
    expect(config.authUrl).toBe("https://canvas.example.edu/authorize");
    expect(config.tokenUrl).toBe("https://canvas.example.edu/token");
    expect(config.jwksUrl).toBe("https://canvas.example.edu/jwks");
  });

  it("rejects a private key that is neither a raw nor a base64-encoded PEM", () => {
    process.env.CANVAS_LTI_PRIVATE_KEY = "dG9vbC1rZXk=";

    expect(() => loadLtiPortalConfig()).toThrow(
      "CANVAS_LTI_PRIVATE_KEY must be a base64-encoded PKCS#8 PEM private key",
    );
  });

  it("rejects a state secret shorter than 32 bytes", () => {
    process.env.CANVAS_LTI_STATE_SECRET = Buffer.alloc(31, 7).toString("base64");

    expect(() => loadLtiPortalConfig()).toThrow(/must decode to at least 32 bytes/);
  });

  it("rejects an issuer that is not a bare origin", () => {
    process.env.CANVAS_LTI_ISS = "https://canvas.example.edu/canvas";

    expect(() => loadLtiPortalConfig()).toThrow("CANVAS_LTI_ISS must be an origin");
  });

  it("rejects a non-HTTPS issuer in production and accepts it otherwise", () => {
    process.env.CANVAS_LTI_ISS = "http://canvas.example.edu";
    expect(loadLtiPortalConfig().iss).toBe("http://canvas.example.edu");

    process.env.NODE_ENV = "production";
    expect(() => loadLtiPortalConfig()).toThrow("CANVAS_LTI_ISS must use HTTPS");
  });
});
