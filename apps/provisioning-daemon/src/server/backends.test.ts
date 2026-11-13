import {
  AesGcmVault,
  PostgresCourseTeachersRepository,
  PostgresDlqRepository,
  PostgresEnrollmentsRepository,
  PostgresGrantsRepository,
  PostgresRosterSyncLogRepository,
  PostgresTokensRepository,
} from "@sjtu-knowledge/provisioning-core";
import { describe, expect, it } from "vitest";
import { type DaemonConfig, loadConfig } from "../config.ts";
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
    WEKNORA_KB_EMBEDDING_MODEL_ID: "emb-1",
    WEKNORA_KB_SUMMARY_MODEL_ID: "sum-1",
    VAULT_ENCRYPTION_KEY: VAULT_KEY,
    ...overrides,
  });
}

describe("buildDeps", () => {
  it("wires the postgres repositories for postgres storage", async () => {
    const { deps, close } = buildDeps(
      makeConfig({ STORAGE: "postgres", DATABASE_URL: "postgres://x" }),
    );

    expect(deps.grants).toBeInstanceOf(PostgresGrantsRepository);
    expect(deps.courseTeachers).toBeInstanceOf(PostgresCourseTeachersRepository);
    expect(deps.tokens).toBeInstanceOf(PostgresTokensRepository);
    expect(deps.enrollments).toBeInstanceOf(PostgresEnrollmentsRepository);
    expect(deps.rosterLog).toBeInstanceOf(PostgresRosterSyncLogRepository);
    expect(deps.dlq).toBeInstanceOf(PostgresDlqRepository);
    expect(deps.vault).toBeInstanceOf(AesGcmVault);
    expect(deps.weknora).toBeInstanceOf(HttpWeKnoraGateway);
    expect(deps.canvas).toBeInstanceOf(HttpCanvasClient);
    expect(typeof close).toBe("function");
    await close();
  });

  it("wires the memory repositories with the real vault and HTTP clients", async () => {
    const { deps, close } = buildDeps(makeConfig());

    expect(deps.grants).toBeInstanceOf(InMemoryGrantsRepository);
    expect(deps.vault).toBeInstanceOf(AesGcmVault);
    expect(deps.weknora).toBeInstanceOf(HttpWeKnoraGateway);
    expect(deps.canvas).toBeInstanceOf(HttpCanvasClient);
    await close();
  });
});
