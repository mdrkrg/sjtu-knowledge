import path from "node:path";

export function resolveDevWebConfig(env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV === "production") throw new Error("Local fake mode must not run in production");
  const port = (name: string, fallback: number, maximum = 65535) => {
    const value = env[name] ?? String(fallback);
    if (
      !/^\d+$/u.test(value) ||
      !Number.isSafeInteger(Number(value)) ||
      Number(value) < 1 ||
      Number(value) > maximum
    ) {
      throw new Error(`${name} must be an integer between 1 and ${maximum}`);
    }
    return Number(value);
  };
  const webPort = port("WEB_FAKE_PORT_BASE", 4400, 65533);
  const dbPort = port("WEB_FAKE_DB_PORT", 5436);
  if (dbPort >= webPort && dbPort <= webPort + 2) {
    throw new Error("WEB_FAKE_DB_PORT must not overlap the three HTTP ports");
  }
  const repoRoot = path.resolve(import.meta.dirname, "..", "..");
  const origin = `http://127.0.0.1:${webPort}`;
  const weknoraUrl = `http://127.0.0.1:${webPort + 1}`;
  const openaiUrl = `http://127.0.0.1:${webPort + 2}`;
  const databaseUrl = `postgresql://postgres:postgres@127.0.0.1:${dbPort}/sjtu_knowledge_dev_fake`;
  return {
    repoRoot,
    webPort,
    dbPort,
    origin,
    weknoraUrl,
    openaiUrl,
    databaseUrl,
    logDir: path.join(repoRoot, "e2e", "test-results", "dev-web", "logs"),
    // Explicit overrides also prevent apps/web/.env from reaching real upstreams.
    webEnv: {
      ...env,
      NODE_ENV: "development",
      HOST: "127.0.0.1",
      PORT: String(webPort),
      WEB_FAKE_DB_PORT: String(dbPort),
      DATABASE_URL: databaseUrl,
      APP_PUBLIC_ORIGIN: origin,
      // Fixed synthetic local-only key keeps persisted development data readable.
      APP_SESSION_ENCRYPTION_KEY: "3q2+7wKcQfVZtMb0LgXJp9Yf8r2N5uHk1sD6wTzAvBc=",
      SESSION_COOKIE_SAMESITE: "Lax",
      LTI_HANDOFF_SHARED_SECRET: "",
      PROVISIONING_DATABASE_URL: "",
      WEKNORA_BASE_URL: weknoraUrl,
      WEKNORA_KB_EMBEDDING_MODEL_ID: "dev-embedding-model",
      WEKNORA_KB_SUMMARY_MODEL_ID: "dev-summary-model",
      WEKNORA_DATASOURCE_URL: weknoraUrl,
      WEKNORA_RETRIEVAL_TIMEOUT_MS: "130000",
      OPENAI_BASE_URL: `${openaiUrl}/v1`,
      OPENAI_API_KEY: "local-echo-not-a-real-key",
      OPENAI_MODEL: "dev-echo",
      OPENAI_TITLE_MODEL: "dev-echo",
      OPENAI_GENERATION_TIMEOUT_MS: "120000",
      OPENAI_GENERATION_IDLE_TIMEOUT_MS: "30000",
      OPENAI_TITLE_TIMEOUT_MS: "10000",
    } satisfies NodeJS.ProcessEnv,
  };
}
