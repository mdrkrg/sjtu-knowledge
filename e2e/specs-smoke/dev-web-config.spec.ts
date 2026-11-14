import { expect, test } from "@playwright/test";
import { resolveDevWebConfig } from "../dev/config";

test("local config isolates persistence and overrides every external auth/model endpoint", () => {
  const config = resolveDevWebConfig({
    HOST: "0.0.0.0",
    DATABASE_URL: "postgresql://remote/production",
    APP_PUBLIC_ORIGIN: "https://remote",
    WEKNORA_BASE_URL: "https://remote",
    WEKNORA_KB_EMBEDDING_MODEL_ID: "real-embedding",
    WEKNORA_KB_SUMMARY_MODEL_ID: "real-summary",
    WEKNORA_DATASOURCE_URL: "https://remote",
    OPENAI_BASE_URL: "https://remote",
    OPENAI_API_KEY: "real-secret",
    OPENAI_MODEL: "real-model",
    OPENAI_TITLE_MODEL: "real-title",
    LTI_HANDOFF_SHARED_SECRET: "real-secret",
    PROVISIONING_DATABASE_URL: "postgresql://remote/provisioning",
    SESSION_COOKIE_SAMESITE: "None",
  });
  expect(config.webEnv).toMatchObject({
    NODE_ENV: "development",
    HOST: "127.0.0.1",
    DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:5436/sjtu_knowledge_dev_fake",
    APP_PUBLIC_ORIGIN: "http://127.0.0.1:4400",
    WEKNORA_BASE_URL: "http://127.0.0.1:4401",
    WEKNORA_KB_EMBEDDING_MODEL_ID: "dev-embedding-model",
    WEKNORA_KB_SUMMARY_MODEL_ID: "dev-summary-model",
    WEKNORA_DATASOURCE_URL: "http://127.0.0.1:4401",
    OPENAI_BASE_URL: "http://127.0.0.1:4402/v1",
    OPENAI_API_KEY: "local-echo-not-a-real-key",
    OPENAI_MODEL: "dev-echo",
    OPENAI_TITLE_MODEL: "dev-echo",
    LTI_HANDOFF_SHARED_SECRET: "",
    PROVISIONING_DATABASE_URL: "",
    SESSION_COOKIE_SAMESITE: "Lax",
  });
  expect(() => resolveDevWebConfig({ NODE_ENV: "production" })).toThrow("production");
  for (const value of ["0", "-1", "65534", "NaN", "4400.5", ""]) {
    expect(() => resolveDevWebConfig({ WEB_FAKE_PORT_BASE: value })).toThrow("WEB_FAKE_PORT_BASE");
  }
  expect(() => resolveDevWebConfig({ WEB_FAKE_DB_PORT: "65536" })).toThrow("WEB_FAKE_DB_PORT");
  expect(() => resolveDevWebConfig({ WEB_FAKE_DB_PORT: "4401" })).toThrow("overlap");
  const moved = resolveDevWebConfig({ WEB_FAKE_PORT_BASE: "4500", WEB_FAKE_DB_PORT: "5437" });
  expect(moved.origin).toBe("http://127.0.0.1:4500");
  expect(moved.databaseUrl).toContain(":5437/sjtu_knowledge_dev_fake");
});
