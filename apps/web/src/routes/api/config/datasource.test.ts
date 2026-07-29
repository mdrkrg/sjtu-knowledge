import { afterEach, describe, expect, it } from "vitest";
import { GET } from "./datasource";

afterEach(() => {
  delete process.env.WEKNORA_DATASOURCE_URL;
});

describe("Canvas DataSource configuration route", () => {
  it("returns a validated HTTP configuration URL", async () => {
    process.env.WEKNORA_DATASOURCE_URL = "https://weknora.example/datasources";

    await expect(GET().json()).resolves.toEqual({
      success: true,
      data: { configured: true, url: "https://weknora.example/datasources" },
    });
  });

  it("reports missing and unsafe configuration as unavailable", async () => {
    await expect(GET().json()).resolves.toEqual({
      success: true,
      data: { configured: false, url: null },
    });

    process.env.WEKNORA_DATASOURCE_URL = "file:///tmp/datasources";
    await expect(GET().json()).resolves.toEqual({
      success: true,
      data: { configured: false, url: null },
    });
  });
});
