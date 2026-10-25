import { afterEach, describe, expect, it, vi } from "vitest";
import { apiUrl, canvasAuthStartUrl } from "./http";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("provisioning browser URLs", () => {
  it("preserves root deployment URLs", () => {
    vi.stubEnv("BASE_URL", "/");
    expect(apiUrl("courses?page=2")).toBe("/api/courses?page=2");
    expect(canvasAuthStartUrl(3)).toBe("/api/auth/canvas/start?courseId=3");
  });

  it("keeps API and Canvas OAuth URLs inside a non-root base", () => {
    vi.stubEnv("BASE_URL", "/provisioning/");
    expect(apiUrl("admin/courses?page=2")).toBe("/provisioning/api/admin/courses?page=2");
    expect(canvasAuthStartUrl()).toBe("/provisioning/api/auth/canvas/start");
  });
});
