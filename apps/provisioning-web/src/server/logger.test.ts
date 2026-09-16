import { describe, expect, it } from "vitest";
import { resolveLogLevel } from "./logger";

describe("resolveLogLevel", () => {
  it("defaults to silent in tests and info elsewhere", () => {
    expect(resolveLogLevel({ NODE_ENV: "test" })).toBe("silent");
    expect(resolveLogLevel({ NODE_ENV: "production" })).toBe("info");
    expect(resolveLogLevel({})).toBe("info");
  });

  it("honors the LOG_LEVEL override", () => {
    expect(resolveLogLevel({ LOG_LEVEL: "debug" })).toBe("debug");
    expect(resolveLogLevel({ NODE_ENV: "production", LOG_LEVEL: "warn" })).toBe("warn");
  });

  it("fails startup on an unknown level", () => {
    expect(() => resolveLogLevel({ LOG_LEVEL: "verbose" })).toThrow("Invalid LOG_LEVEL: verbose");
  });
});
