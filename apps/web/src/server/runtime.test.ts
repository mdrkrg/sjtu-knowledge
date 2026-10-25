import { describe, expect, it, vi } from "vitest";
import { startWebRuntime, validateWebRuntimeEnvironment } from "./runtime.mjs";

const validEnvironment = (): NodeJS.ProcessEnv => ({
  APP_PUBLIC_ORIGIN: "https://knowledge.example.edu",
  APP_SESSION_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  DATABASE_URL: "postgresql://postgres:postgres@localhost/knowledge",
  LOG_LEVEL: "info",
});

describe("validateWebRuntimeEnvironment", () => {
  it("returns normalized startup configuration", () => {
    expect(validateWebRuntimeEnvironment(validEnvironment())).toEqual({
      databaseUrl: "postgresql://postgres:postgres@localhost/knowledge",
      encryptionKey: Buffer.alloc(32, 7).toString("base64"),
      logLevel: "info",
      publicOrigin: "https://knowledge.example.edu",
    });
  });

  it.each([
    ["LOG_LEVEL", "verbose", "Invalid LOG_LEVEL"],
    ["APP_PUBLIC_ORIGIN", "https://knowledge.example.edu/web", "exact URL origin"],
    ["APP_SESSION_ENCRYPTION_KEY", "short", "32-byte base64 value"],
    ["APP_SESSION_ENCRYPTION_KEY", `${"A".repeat(42)}B=`, "32-byte base64 value"],
    ["DATABASE_URL", "", "DATABASE_URL is required"],
  ])("rejects an invalid %s", (key, value, message) => {
    expect(() => validateWebRuntimeEnvironment({ ...validEnvironment(), [key]: value })).toThrow(
      message,
    );
  });

  it("accepts a canonical key without base64 padding", () => {
    const encryptionKey = Buffer.alloc(32, 7).toString("base64").replace(/=+$/, "");

    expect(
      validateWebRuntimeEnvironment({
        ...validEnvironment(),
        APP_SESSION_ENCRYPTION_KEY: encryptionKey,
      }).encryptionKey,
    ).toBe(encryptionKey);
  });
});

describe("startWebRuntime", () => {
  it("owns scheduler and database shutdown as one reusable lifecycle", async () => {
    const end = vi.fn().mockResolvedValue(undefined);
    const pool = { end };
    const createPool = vi.fn(() => pool);
    const stopScheduler = vi.fn();
    const startScheduler = vi.fn(() => ({
      initial: Promise.resolve(undefined),
      stop: stopScheduler,
    }));
    const log = vi.fn();

    const runtime = startWebRuntime({
      environment: validEnvironment(),
      log,
      createPool: createPool as never,
      startScheduler: startScheduler as never,
    });

    expect(createPool).toHaveBeenCalledWith({
      connectionString: "postgresql://postgres:postgres@localhost/knowledge",
    });
    expect(startScheduler).toHaveBeenCalledWith({ database: { pool }, log });

    await runtime.stop();
    await runtime.stop();

    expect(stopScheduler).toHaveBeenCalledOnce();
    expect(end).toHaveBeenCalledOnce();
  });
});
