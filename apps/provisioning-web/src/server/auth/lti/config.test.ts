import { afterEach, describe, expect, it } from "vitest";
import { frameAncestorsDirective } from "./config";

function setLtiEnv(iss?: string): void {
  if (iss === undefined) delete process.env.CANVAS_LTI_ISS;
  else process.env.CANVAS_LTI_ISS = iss;
  process.env.CANVAS_LTI_CLIENT_ID = "10000000000001";
  process.env.CANVAS_LTI_STATE_SECRET = "A".repeat(44);
  process.env.CANVAS_LTI_PRIVATE_KEY = "dG9vbC1rZXk=";
}

afterEach(() => {
  delete process.env.CANVAS_LTI_ISS;
  delete process.env.CANVAS_LTI_CLIENT_ID;
  delete process.env.CANVAS_LTI_STATE_SECRET;
  delete process.env.CANVAS_LTI_PRIVATE_KEY;
  delete process.env.CANVAS_LTI_FRAME_ANCESTORS;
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
