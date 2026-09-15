// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { getLtiRuntime } from "./tool";

const LTI_ENV_VARS = ["CANVAS_LTI_ISS", "CANVAS_LTI_CLIENT_ID"] as const;

afterEach(() => {
  for (const name of LTI_ENV_VARS) delete process.env[name];
  delete process.env.APP_PUBLIC_ORIGIN;
});

describe("getLtiRuntime", () => {
  it("retries initialization after a failure instead of caching the rejection", async () => {
    process.env.CANVAS_LTI_ISS = "https://canvas.test";
    process.env.APP_PUBLIC_ORIGIN = "https://portal.test";
    await expect(getLtiRuntime()).rejects.toThrow("CANVAS_LTI_CLIENT_ID is required");

    delete process.env.CANVAS_LTI_ISS;
    await expect(getLtiRuntime()).rejects.toThrow("CANVAS_LTI_ISS is required");
  });
});
