import { copyFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { runPortalCommand } from "../dev/portal-command.ts";
import { resolveDevPortalConfig } from "../dev/portal-config.ts";

async function createFixtureConfig(mode = "ok") {
  const root = await mkdtemp(path.join(os.tmpdir(), "portal-command-"));
  const sourceDir = path.join(root, "apps", "provisioning-daemon", "src");
  await mkdir(sourceDir, { recursive: true });
  await copyFile(
    path.resolve(import.meta.dirname, "../fixtures/portal-cli.ts"),
    path.join(sourceDir, "main.ts"),
  );
  const config = resolveDevPortalConfig({});
  return {
    ...config,
    repoRoot: root,
    logDir: path.join(root, "logs"),
    daemonEnv: {
      ...config.daemonEnv,
      FIXTURE_MODE: mode,
      FIXTURE_READY: path.join(root, "ready"),
    },
  };
}

test("runner invokes the daemon with fixed arguments and records its output", async () => {
  const config = await createFixtureConfig();
  try {
    let output = "";
    await runPortalCommand(
      config,
      "poll-once",
      (text) => {
        output += text;
      },
      new AbortController().signal,
    );
    expect(output).toContain('"argv":["--mode","dev","poll-once"]');
    expect(output).toContain("fixture stderr");
    const logPath = output.match(/^Log: (.+)$/mu)?.[1];
    expect(logPath).toBeTruthy();
    expect(await readFile(logPath ?? "", "utf8")).toContain("fixture stderr");
  } finally {
    await rm(config.repoRoot, { recursive: true, force: true });
  }
});

test("runner rejects a database outside its sandbox configuration", async () => {
  const config = resolveDevPortalConfig({});
  await expect(
    runPortalCommand(
      { ...config, daemonEnv: { ...config.daemonEnv, DATABASE_URL: "postgresql://remote/db" } },
      "poll-once",
      () => {},
      new AbortController().signal,
    ),
  ).rejects.toThrow("Unsafe");
});

test("runner abort kills its process group", async () => {
  const config = await createFixtureConfig("hang");
  const controller = new AbortController();
  try {
    const command = runPortalCommand(config, "poll-once", () => {}, controller.signal, 10_000);
    await expect
      .poll(async () => readFile(config.daemonEnv.FIXTURE_READY, "utf8").catch(() => ""))
      .not.toBe("");
    const pid = Number(await readFile(config.daemonEnv.FIXTURE_READY, "utf8"));
    controller.abort();
    await expect(command).rejects.toThrow("interrupted");
    expect(() => process.kill(pid, 0)).toThrow();
  } finally {
    controller.abort();
    await rm(config.repoRoot, { recursive: true, force: true });
  }
});
