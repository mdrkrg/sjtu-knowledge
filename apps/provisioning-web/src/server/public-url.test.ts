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

    expect(publicAppUrl("api/lti/launch")).toBe("https://knowledge.example.edu/api/lti/launch");
  });

  it("keeps public URLs inside a non-root application base", () => {
    process.env.APP_PUBLIC_ORIGIN = "https://knowledge.example.edu";
    vi.stubEnv("BASE_URL", "/provisioning/");

    expect(publicAppUrl("api/lti/launch")).toBe(
      "https://knowledge.example.edu/provisioning/api/lti/launch",
    );
  });
});
