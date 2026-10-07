import { expect, test } from "@playwright/test";
import { portalCommandArgs } from "../dev/portal-command.ts";
import { assertPortalSandboxDatabase, resolveDevPortalConfig } from "../dev/portal-config.ts";
import { PORTAL_COMMANDS } from "../dev/portal-protocol.ts";
import { run } from "../harness/exec.ts";

test("sandbox configuration isolates its database, upstreams, and secrets", () => {
  const config = resolveDevPortalConfig({
    PATH: process.env.PATH,
    DATABASE_URL: "postgresql://remote/production",
    STORAGE: "memory",
    NODE_OPTIONS: "--import malicious.js",
    HTTP_PROXY: "http://remote",
    ENV_FILE: "/secret/.env",
    CANVAS_BASE_URL: "https://real.canvas",
    WEKNORA_BASE_URL: "https://real.weknora",
    VAULT_ENCRYPTION_KEY: "secret",
  });
  const databaseUrl = "postgresql://postgres:postgres@127.0.0.1:5437/provisioning_dev_fake";
  expect(config.portalEnv).toMatchObject({
    HOST: "127.0.0.1",
    NODE_ENV: "development",
    DATABASE_URL: databaseUrl,
    CANVAS_BASE_URL: "http://127.0.0.1:4502",
  });
  expect(config.daemonEnv).toMatchObject({
    STORAGE: "postgres",
    DATABASE_URL: databaseUrl,
    CANVAS_BASE_URL: "http://127.0.0.1:4502",
    WEKNORA_BASE_URL: "http://127.0.0.1:4501",
  });
  for (const env of [config.portalEnv, config.daemonEnv]) {
    expect(env.NODE_OPTIONS).toBeUndefined();
    expect(env.HTTP_PROXY).toBeUndefined();
    expect(env.ENV_FILE).not.toBe("/secret/.env");
    expect(env.VAULT_ENCRYPTION_KEY).not.toBe("secret");
  }
  expect(config.portalEnv.VAULT_ENCRYPTION_KEY).toBe(config.daemonEnv.VAULT_ENCRYPTION_KEY);
});

test("config rejects production, overlapping ports, and other databases", () => {
  expect(() => resolveDevPortalConfig({ NODE_ENV: "production" })).toThrow("production");
  expect(() => resolveDevPortalConfig({ PORTAL_FAKE_DB_PORT: "4501" })).toThrow("overlap");
  expect(() =>
    assertPortalSandboxDatabase("postgresql://postgres:postgres@127.0.0.1:5437/provisioning_e2e"),
  ).toThrow("dedicated");
});

test("CLI argv is built from a fixed batch-command allowlist", () => {
  expect(PORTAL_COMMANDS).toEqual(["poll-once", "provision-pending", "roster-sweep", "dlq-replay"]);
  expect(portalCommandArgs("poll-once")).toEqual(["src/main.ts", "--mode", "dev", "poll-once"]);
  expect(() => portalCommandArgs("watch")).toThrow("Unsupported");
});

test("native Node loads the standalone launcher without Playwright's import resolver", async () => {
  const config = resolveDevPortalConfig({});
  await expect(
    run(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
      import { registerHooks } from 'node:module';
      registerHooks({ resolve(specifier, context, next) {
        if (specifier === '@sjtu-knowledge/provisioning-core') throw new Error('Core must be built before loading world seeds');
        return next(specifier, context);
      } });
      await import('./e2e/dev/portal.ts');
    `,
      ],
      {
        cwd: config.repoRoot,
      },
    ),
  ).resolves.toBe("");
});
