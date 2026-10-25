import { afterEach, describe, expect, it, vi } from "vitest";
import { apiUrl, documentDownloadUrl, markdownResourceUrl, oauthStartUrl } from "./http";

afterEach(() => vi.unstubAllEnvs());

describe("base-aware browser URLs", () => {
  it("preserves root deployment URLs", () => {
    vi.stubEnv("BASE_URL", "/");
    expect(oauthStartUrl()).toBe("/api/auth/oauth/start");
    expect(documentDownloadUrl("document/1", "workspace 1")).toBe(
      "/api/documents/document%2F1/download?workspace_id=workspace+1",
    );
  });

  it("keeps API forms, downloads, and Markdown resources inside a non-root base", () => {
    vi.stubEnv("BASE_URL", "/web/");
    expect(apiUrl("sessions?limit=30")).toBe("/web/api/sessions?limit=30");
    expect(oauthStartUrl()).toBe("/web/api/auth/oauth/start");
    expect(documentDownloadUrl("document/1", "workspace-1")).toBe(
      "/web/api/documents/document%2F1/download?workspace_id=workspace-1",
    );
    expect(markdownResourceUrl("/api/documents/1/images?file_path=one.png")).toBe(
      "/web/api/documents/1/images?file_path=one.png",
    );
  });
});
