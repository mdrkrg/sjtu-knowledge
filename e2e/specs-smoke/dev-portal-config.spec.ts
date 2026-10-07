import { expect, test } from "@playwright/test";
import { PORTAL_COMMANDS, portalCommandArgs } from "../dev/portal-command.ts";
import { assertPortalSandboxDatabase, resolveDevPortalConfig } from "../dev/portal-config.ts";

test("Portal sandbox pins DB, credentials and upstreams without ambient loaders/proxies", () => {
  const config = resolveDevPortalConfig({
    PATH: process.env.PATH,
    DATABASE_URL: "postgresql://remote/production",
    STORAGE: "memory",
    NODE_OPTIONS: "--import malicious.js",
    HTTP_PROXY: "http://remote",
    ENV_FILE: "/secret/.env",
    CANVAS_BASE_URL: "https://real.canvas",
    CANVAS_LTI_AUTH_URL: "https://real.canvas/auth",
    CANVAS_ADMIN_TOKEN: "secret",
    WEKNORA_BASE_URL: "https://real.weknora",
    WEKNORA_PLATFORM_API_KEY: "secret",
    VAULT_ENCRYPTION_KEY: "secret",
    OPS_EMAIL_WHITELIST: "real@example.com",
  });
  const db = "postgresql://postgres:postgres@127.0.0.1:5437/provisioning_dev_fake";
  expect(config.portalEnv).toMatchObject({
    HOST: "127.0.0.1",
    NODE_ENV: "development",
    DATABASE_URL: db,
    CANVAS_BASE_URL: "http://127.0.0.1:4502",
    CANVAS_LTI_AUTH_URL: "http://127.0.0.1:4502/api/lti/authorize_redirect",
    CANVAS_LTI_TOKEN_URL: "http://127.0.0.1:4502/login/oauth2/token",
    CANVAS_LTI_JWKS_URL: "http://127.0.0.1:4502/api/lti/security/jwks",
    CANVAS_LTI_FRAME_ANCESTORS: "http://127.0.0.1:4502 http://127.0.0.1:4503",
    OPS_EMAIL_WHITELIST: "admin@portal.local",
    SESSION_COOKIE_SAMESITE: "Lax",
  });
  expect(config.daemonEnv).toMatchObject({
    STORAGE: "postgres",
    NODE_ENV: "development",
    DATABASE_URL: db,
    CANVAS_ADMIN_TOKEN: "",
    CANVAS_BASE_URL: "http://127.0.0.1:4502",
    WEKNORA_BASE_URL: "http://127.0.0.1:4501",
    WEKNORA_PLATFORM_API_KEY: "portal-sandbox-platform-key",
  });
  for (const env of [config.portalEnv, config.daemonEnv]) {
    expect(env.NODE_OPTIONS).toBeUndefined();
    expect(env.HTTP_PROXY).toBeUndefined();
    expect(env.ENV_FILE).not.toBe("/secret/.env");
    expect(env.VAULT_ENCRYPTION_KEY).not.toBe("secret");
  }
  expect(config.portalEnv.VAULT_ENCRYPTION_KEY).toBe(config.daemonEnv.VAULT_ENCRYPTION_KEY);
});

test("config rejects production, malformed/overlapping ports and non-sandbox databases", () => {
  expect(() => resolveDevPortalConfig({ NODE_ENV: "production" })).toThrow("production");
  for (const value of ["0", "-1", "65533", "NaN", "4500.5", ""]) {
    expect(() => resolveDevPortalConfig({ PORTAL_FAKE_PORT_BASE: value })).toThrow(
      "PORTAL_FAKE_PORT_BASE",
    );
  }
  expect(() => resolveDevPortalConfig({ PORTAL_FAKE_DB_PORT: "65536" })).toThrow(
    "PORTAL_FAKE_DB_PORT",
  );
  expect(() => resolveDevPortalConfig({ PORTAL_FAKE_DB_PORT: "4501" })).toThrow("overlap");
  const moved = resolveDevPortalConfig({
    PORTAL_FAKE_PORT_BASE: "4600",
    PORTAL_FAKE_DB_PORT: "5447",
  });
  expect(moved.controlOrigin).toBe("http://127.0.0.1:4603");
  expect(moved.provisioningDbUrl).toContain(":5447/provisioning_dev_fake");
  for (const url of [
    "postgresql://postgres:postgres@localhost:5437/provisioning_dev_fake",
    "postgresql://postgres:postgres@127.0.0.1:5437/provisioning_e2e",
    "postgresql://postgres:postgres@127.0.0.1/provisioning_dev_fake",
    "postgresql://postgres:postgres@127.0.0.1:5437/provisioning_dev_fake?host=remote",
    "postgresql://other:postgres@127.0.0.1:5437/provisioning_dev_fake",
  ]) {
    expect(() => assertPortalSandboxDatabase(url)).toThrow("dedicated");
  }
});

test("CLI argv only allows five batch commands and the dry-run flag", () => {
  for (const command of PORTAL_COMMANDS) {
    expect(portalCommandArgs(command, false)).toEqual(["src/main.ts", command]);
    expect(portalCommandArgs(command, true)).toEqual(["src/main.ts", "--dry-run", command]);
  }
  for (const command of ["watch", "grant", "bootstrap-canvas", "retention-cleanup --loop", "sh"]) {
    expect(() => portalCommandArgs(command, false)).toThrow("Unsupported");
  }
});
