import { describe, expect, it } from "vitest";
import { type DaemonConfig, loadConfig } from "../config.ts";
import { AesGcmVault } from "./aesgcm-vault.ts";
import { buildDeps } from "./backends.ts";
import { HttpCanvasClient } from "./canvas-http.ts";
import { InMemoryGrantsRepository } from "./memory.ts";
import { HttpWeKnoraGateway } from "./weknora-http.ts";

const VAULT_KEY = Buffer.alloc(32, 7).toString("base64");

function makeConfig(overrides: NodeJS.ProcessEnv = {}): DaemonConfig {
  return loadConfig({
    STORAGE: "memory",
    CANVAS_BASE_URL: "https://canvas.test",
    CANVAS_CLIENT_ID: "client-id",
    CANVAS_CLIENT_SECRET: "client-secret",
    WEKNORA_BASE_URL: "https://weknora.test",
    WEKNORA_PLATFORM_API_KEY: "platform-key",
    VAULT_ENCRYPTION_KEY: VAULT_KEY,
    ...overrides,
  });
}

describe("buildDeps", () => {
  it("throws for the postgres backend until it is wired", () => {
    expect(() =>
      buildDeps(makeConfig({ STORAGE: "postgres", DATABASE_URL: "postgres://x" })),
    ).toThrow("postgres storage is not wired yet");
  });

  it("wires the memory repositories with the real vault and HTTP clients", () => {
    const deps = buildDeps(makeConfig());

    expect(deps.grants).toBeInstanceOf(InMemoryGrantsRepository);
    expect(deps.vault).toBeInstanceOf(AesGcmVault);
    expect(deps.weknora).toBeInstanceOf(HttpWeKnoraGateway);
    expect(deps.canvas).toBeInstanceOf(HttpCanvasClient);
  });
});
