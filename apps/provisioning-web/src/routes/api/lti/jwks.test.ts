import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  getLtiRuntime: vi.fn(),
  getJWKS: vi.fn(),
}));

vi.mock("@/server/auth/lti/tool", () => ({ getLtiRuntime: fixture.getLtiRuntime }));
vi.mock("@/server/logger", async () => {
  const { mockPortalLogger } = await import("@/server/test-support/logger");
  return mockPortalLogger();
});

import { lastLog } from "@/server/test-support/logger";
import { GET } from "./jwks";

beforeEach(() => {
  vi.clearAllMocks();
  process.env.CANVAS_LTI_ISS = "https://canvas.test";
  process.env.CANVAS_LTI_CLIENT_ID = "10000000000001";
  process.env.CANVAS_LTI_STATE_SECRET = "A".repeat(44);
  process.env.CANVAS_LTI_PRIVATE_KEY = "dG9vbC1rZXk=";
  fixture.getLtiRuntime.mockResolvedValue({
    tool: { getJWKS: fixture.getJWKS },
  });
});

describe("GET /api/lti/jwks", () => {
  it("publishes the tool JWKS", async () => {
    fixture.getJWKS.mockResolvedValue({ keys: [{ kid: "main", kty: "RSA" }] });

    const response = await GET();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ keys: [{ kid: "main", kty: "RSA" }] });
  });

  it("logs jwks failures", async () => {
    fixture.getJWKS.mockRejectedValue(new Error("key unavailable"));

    const response = await GET();

    expect(response.status).toBe(500);
    expect(lastLog("error")?.event).toBe("lti.jwks_failed");
  });

  it("returns 404 when the CANVAS_LTI_* env vars are unset", async () => {
    delete process.env.CANVAS_LTI_ISS;
    delete process.env.CANVAS_LTI_CLIENT_ID;
    delete process.env.CANVAS_LTI_STATE_SECRET;
    delete process.env.CANVAS_LTI_PRIVATE_KEY;

    const response = await GET();

    expect(response.status).toBe(404);
    expect(fixture.getLtiRuntime).not.toHaveBeenCalled();
  });
});
