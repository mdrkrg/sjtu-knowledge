import { afterEach, describe, expect, it, vi } from "vitest";
import { publicAppUrl } from "./public-url";

afterEach(() => {
  vi.unstubAllEnvs();
  delete process.env.APP_PUBLIC_ORIGIN;
});

describe("publicAppUrl", () => {
  it("combines the configured origin with the root application base", () => {
    process.env.APP_PUBLIC_ORIGIN = "https://knowledge.example.edu";
    vi.stubEnv("BASE_URL", "/");

    expect(publicAppUrl("api/auth/oauth/callback")).toBe(
      "https://knowledge.example.edu/api/auth/oauth/callback",
    );
  });

  it("keeps public URLs inside a non-root application base", () => {
    process.env.APP_PUBLIC_ORIGIN = "https://knowledge.example.edu";
    vi.stubEnv("BASE_URL", "/web/");

    expect(publicAppUrl("/?lti_error=lti_invalid_ticket")).toBe(
      "https://knowledge.example.edu/web/?lti_error=lti_invalid_ticket",
    );
  });
});
