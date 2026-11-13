import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "./config.ts";

function requiredEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    DATABASE_URL: "postgres://localhost/sjtu",
    CANVAS_BASE_URL: "https://canvas.test",
    CANVAS_CLIENT_ID: "client-id",
    CANVAS_CLIENT_SECRET: "client-secret",
    WEKNORA_BASE_URL: "https://weknora.test",
    WEKNORA_PLATFORM_API_KEY: "platform-key",
    WEKNORA_KB_EMBEDDING_MODEL_ID: "emb-1",
    WEKNORA_KB_SUMMARY_MODEL_ID: "sum-1",
    OPS_SESSION_ENCRYPTION_KEY: "ops-key",
    ...overrides,
  };
}

describe("loadConfig", () => {
  it("applies documented defaults for every optional interval", () => {
    const config = loadConfig(requiredEnv());
    expect(config).toMatchObject({
      logLevel: "info",
      logPretty: false,
      provisionPollIntervalMs: 30_000,
      rosterSweepIntervalHours: 6,
      dlqReplayIntervalMs: 300_000,
      dlqBaseBackoffMs: 300_000,
      dlqMaxRetries: 10,
      leftEnrollmentRetentionDays: 30,
      rosterLogRetentionDays: 90,
      tokenRetentionDays: 90,
      dlqRetentionDays: 365,
      retentionCleanupIntervalSeconds: 86_400,
      healthPort: 8080,
    });
  });

  it("parses explicit overrides for intervals and log level", () => {
    const config = loadConfig(
      requiredEnv({
        LOG_LEVEL: "debug",
        LOG_PRETTY: "1",
        PROVISION_POLL_INTERVAL_MS: "15000",
        ROSTER_SWEEP_INTERVAL_HOURS: "2",
        DLQ_REPLAY_INTERVAL_MS: "120000",
        DLQ_BASE_BACKOFF_MS: "60000",
        DLQ_MAX_RETRIES: "3",
        ENROLLMENT_LEFT_RETENTION_DAYS: "730",
        ROSTER_LOG_RETENTION_DAYS: "30",
        TOKEN_RETENTION_DAYS: "180",
        DLQ_RETENTION_DAYS: "60",
        RETENTION_CLEANUP_INTERVAL_SECONDS: "3600",
        HEALTH_PORT: "9090",
      }),
    );
    expect(config).toMatchObject({
      logLevel: "debug",
      logPretty: true,
      provisionPollIntervalMs: 15_000,
      rosterSweepIntervalHours: 2,
      dlqReplayIntervalMs: 120_000,
      dlqBaseBackoffMs: 60_000,
      dlqMaxRetries: 3,
      leftEnrollmentRetentionDays: 730,
      rosterLogRetentionDays: 30,
      tokenRetentionDays: 180,
      dlqRetentionDays: 60,
      retentionCleanupIntervalSeconds: 3600,
      healthPort: 9090,
    });
  });

  it("rejects a missing required credential with the variable name", () => {
    for (const name of [
      "DATABASE_URL",
      "CANVAS_BASE_URL",
      "CANVAS_CLIENT_ID",
      "CANVAS_CLIENT_SECRET",
      "WEKNORA_BASE_URL",
      "WEKNORA_PLATFORM_API_KEY",
    ]) {
      const env = requiredEnv();
      delete env[name];
      expect(() => loadConfig(env)).toThrow(
        new ConfigError(`missing required environment variable: ${name}`),
      );
    }
  });

  it("trims model IDs", () => {
    const config = loadConfig(
      requiredEnv({
        WEKNORA_KB_EMBEDDING_MODEL_ID: " emb-1 ",
        WEKNORA_KB_SUMMARY_MODEL_ID: " sum-1 ",
      }),
    );
    expect(config).toMatchObject({
      weknoraKbEmbeddingModelId: "emb-1",
      weknoraKbSummaryModelId: "sum-1",
    });
  });

  it.each([undefined, "", "  "])("allows startup with missing or blank model IDs: %j", (value) => {
    const config = loadConfig(
      requiredEnv({
        WEKNORA_KB_EMBEDDING_MODEL_ID: value,
        WEKNORA_KB_SUMMARY_MODEL_ID: value,
      }),
    );
    expect(config).toMatchObject({
      weknoraKbEmbeddingModelId: "",
      weknoraKbSummaryModelId: "",
    });
  });

  it("rejects an interval that is not a positive integer", () => {
    for (const name of [
      "PROVISION_POLL_INTERVAL_MS",
      "ROSTER_SWEEP_INTERVAL_HOURS",
      "DLQ_REPLAY_INTERVAL_MS",
      "DLQ_BASE_BACKOFF_MS",
      "DLQ_MAX_RETRIES",
      "ENROLLMENT_LEFT_RETENTION_DAYS",
      "ROSTER_LOG_RETENTION_DAYS",
      "TOKEN_RETENTION_DAYS",
      "DLQ_RETENTION_DAYS",
      "RETENTION_CLEANUP_INTERVAL_SECONDS",
      "HEALTH_PORT",
    ]) {
      expect(() => loadConfig(requiredEnv({ [name]: "soon" }))).toThrow(
        new ConfigError(`${name} must be a positive integer, got soon`),
      );
    }
  });

  it("rejects an unknown log level", () => {
    expect(() => loadConfig(requiredEnv({ LOG_LEVEL: "verbose" }))).toThrow(
      new ConfigError("LOG_LEVEL must be one of debug, info, warn, error, got verbose"),
    );
  });

  it("prefers the vault key and falls back to the session key", () => {
    const fallback = loadConfig(requiredEnv());
    expect(fallback.vaultEncryptionKey).toBe("ops-key");
    const explicit = loadConfig(requiredEnv({ VAULT_ENCRYPTION_KEY: "vault-key" }));
    expect(explicit.vaultEncryptionKey).toBe("vault-key");
  });

  it("defaults to postgres storage and requires a database url", () => {
    expect(loadConfig(requiredEnv()).storage).toBe("postgres");
    const env = requiredEnv();
    delete env.DATABASE_URL;
    expect(() => loadConfig(env)).toThrow(/DATABASE_URL/);
  });

  it("runs the memory backend without a database url", () => {
    const env = requiredEnv({ STORAGE: "memory" });
    delete env.DATABASE_URL;
    expect(loadConfig(env).storage).toBe("memory");
  });

  it("rejects an unknown storage backend", () => {
    expect(() => loadConfig(requiredEnv({ STORAGE: "redis" }))).toThrow(
      new ConfigError("STORAGE must be one of postgres, memory, got redis"),
    );
  });

  it("rejects a configuration with no encryption key at all", () => {
    const env = requiredEnv();
    delete env.OPS_SESSION_ENCRYPTION_KEY;
    expect(() => loadConfig(env)).toThrow(ConfigError);
  });

  it("defaults the oauth redirect uri and scopes for the terminal grant flow", () => {
    const config = loadConfig(requiredEnv());
    expect(config.canvasOauthRedirectUri).toBe("urn:ietf:wg:oauth:2.0:oob");
    expect(config.canvasOauthScopes).toEqual([
      "url:GET|/api/v1/users/:user_id/profile",
      "url:GET|/api/v1/users/:id",
      "url:GET|/api/v1/courses",
      "url:GET|/api/v1/courses/:id",
      "url:GET|/api/v1/courses/:course_id/enrollments",
      "url:GET|/api/v1/courses/:course_id/folders/:id",
      "url:GET|/api/v1/folders/:id",
      "url:GET|/api/v1/folders/:id/folders",
      "url:GET|/api/v1/folders/:id/files",
      "url:GET|/api/v1/files/:id",
    ]);
  });

  it("parses oauth redirect and scope overrides", () => {
    const config = loadConfig(
      requiredEnv({
        CANVAS_OAUTH_REDIRECT_URI: "https://portal.sjtu.edu.cn/callback",
        CANVAS_OAUTH_SCOPES:
          "url:GET|/api/v1/courses/:id, ,url:GET|/api/v1/courses/:course_id/users",
      }),
    );
    expect(config.canvasOauthRedirectUri).toBe("https://portal.sjtu.edu.cn/callback");
    expect(config.canvasOauthScopes).toEqual([
      "url:GET|/api/v1/courses/:id",
      "url:GET|/api/v1/courses/:course_id/users",
    ]);
  });

  it("treats an empty scope override like the default", () => {
    expect(loadConfig(requiredEnv({ CANVAS_OAUTH_SCOPES: "" })).canvasOauthScopes).toEqual([
      "url:GET|/api/v1/users/:user_id/profile",
      "url:GET|/api/v1/users/:id",
      "url:GET|/api/v1/courses",
      "url:GET|/api/v1/courses/:id",
      "url:GET|/api/v1/courses/:course_id/enrollments",
      "url:GET|/api/v1/courses/:course_id/folders/:id",
      "url:GET|/api/v1/folders/:id",
      "url:GET|/api/v1/folders/:id/folders",
      "url:GET|/api/v1/folders/:id/files",
      "url:GET|/api/v1/files/:id",
    ]);
  });
});
