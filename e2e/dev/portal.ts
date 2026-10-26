import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Client } from "pg";
import { startFakeCanvas } from "../fakes/canvas.ts";
import type { FakeServer } from "../fakes/support.ts";
import { startFakeWeknora } from "../fakes/weknora.ts";
import {
  E2E_CANVAS_CLIENT_ID,
  E2E_CANVAS_CLIENT_SECRET,
  fakeCanvasLtiOptions,
} from "../harness/apps.ts";
import {
  ensurePortAvailable,
  type ProcessHandle,
  resolveComposeCommand,
  startProcess,
  stopProcess,
  waitForPostgres,
  waitForUrl,
} from "../harness/exec.ts";
import { runPortalCommand } from "./portal-command.ts";
import { type DevPortalConfig, resolveDevPortalConfig } from "./portal-config.ts";
import { type PortalControlOptions, startPortalControl } from "./portal-control.ts";
import { lockPortalDatabase } from "./portal-database.ts";

export interface DevPortalOptions {
  /** Explicit environment used to derive all sandbox ports and child settings. */
  env?: NodeJS.ProcessEnv;
  /** Abort startup or stop a running sandbox. */
  signal?: AbortSignal;
  /** Isolate integration-test Compose resources from the manual sandbox. */
  composeProject?: string;
}

async function runSetupStep(
  config: DevPortalConfig,
  signal: AbortSignal,
  name: string,
  executable: string,
  args: string[],
): Promise<void> {
  signal.throwIfAborted();
  const handle = startProcess(name, executable, args, {
    cwd: config.repoRoot,
    env: config.portalEnv,
    logDir: config.logDir,
    recordState: false,
  });
  const abort = () => {
    void stopProcess(handle, 1000);
  };
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  const timer = setTimeout(abort, 300_000);
  try {
    const code = await handle.exitCode;
    signal.throwIfAborted();
    if (code !== 0) throw new Error(`${name} failed (${code}); see ${handle.logPath}`);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    await stopProcess(handle, 1000);
  }
}

function createPortalProcessManager(config: DevPortalConfig, signal: AbortSignal) {
  let portal: ProcessHandle | undefined;
  const expectedExits = new Set<number>();
  const { exited, reportFailure } = (() => {
    let rejectExit: (error: Error) => void = () => {};
    const exited = new Promise<void>((_resolve, reject) => {
      rejectExit = reject;
    });
    // Consumers race this promise later; mark early process failures as observed now.
    void exited.catch(() => {});
    return { exited, reportFailure: (error: Error) => rejectExit(error) };
  })();

  return {
    exited,
    reportFailure,
    async stop(): Promise<void> {
      if (!portal) return;
      expectedExits.add(portal.pid);
      await stopProcess(portal);
    },
    async start(): Promise<void> {
      signal.throwIfAborted();
      const handle = startProcess(
        "portal-fake",
        "pnpm",
        ["exec", "vite", "dev", "--host", "127.0.0.1", "--port", String(config.portalPort)],
        {
          cwd: path.join(config.repoRoot, "apps/provisioning-web"),
          env: config.portalEnv,
          logDir: config.logDir,
          recordState: false,
        },
      );
      portal = handle;
      void handle.exitCode.then((code) => {
        if (!signal.aborted && !expectedExits.has(handle.pid)) {
          reportFailure(new Error(`Portal exited unexpectedly (${code}); see ${handle.logPath}`));
        }
      }, reportFailure);
      await Promise.race([
        waitForUrl(config.portalOrigin, 120_000, "local Portal", signal),
        exited,
      ]);
      signal.throwIfAborted();
      const courses = await fetch(`${config.portalOrigin}/courses`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
      });
      if (!courses.ok) {
        throw new Error(`Portal courses returned ${courses.status}; see ${handle.logPath}`);
      }
    },
  };
}

async function startFakeUpstreams(config: DevPortalConfig, fakes: FakeServer[]) {
  const controlToken = randomBytes(32).toString("hex");
  const canvas = await startFakeCanvas({
    port: config.portalPort + 2,
    clientId: E2E_CANVAS_CLIENT_ID,
    clientSecret: E2E_CANVAS_CLIENT_SECRET,
    lti: fakeCanvasLtiOptions(config),
    controlToken,
    requestLimit: 500,
  });
  fakes.push(canvas);
  const weknora = await startFakeWeknora({
    port: config.portalPort + 1,
    ltiSharedSecret: "portal-sandbox-disabled",
    platformApiKey: config.weknoraPlatformApiKey,
    controlToken,
    requestLimit: 500,
  });
  fakes.push(weknora);
  return { canvas, weknora, controlToken };
}

/** Importable launcher for dedicated sandbox integration tests; no destructive E2E setup. */
export async function startDevPortal(options: DevPortalOptions = {}) {
  const env = options.env ?? process.env;
  const config = resolveDevPortalConfig(env);
  const controller = new AbortController();
  const signal = options.signal
    ? AbortSignal.any([options.signal, controller.signal])
    : controller.signal;
  const fakes: FakeServer[] = [];
  const portalProcess = createPortalProcessManager(config, signal);
  let client: Client | undefined;
  let control: Awaited<ReturnType<typeof startPortalControl>> | undefined;
  let shutdown: Promise<void> | undefined;
  const stopped = new Promise<void>((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });
  const closeSandbox = () => {
    shutdown ??= (async () => {
      controller.abort();
      try {
        await control?.close();
      } finally {
        try {
          await portalProcess.stop();
        } finally {
          try {
            await Promise.all(fakes.map((fake) => fake.close()));
          } finally {
            await client?.end();
          }
        }
      }
    })();
    return shutdown;
  };
  await mkdir(config.logDir, { recursive: true });
  try {
    for (let port = config.portalPort; port <= config.controlPort; port++) {
      await ensurePortAvailable(port);
      signal.throwIfAborted();
    }
    const compose = await resolveComposeCommand(env.PORTAL_FAKE_COMPOSE_COMMAND, {
      cwd: config.repoRoot,
      signal,
    });
    await runSetupStep(config, signal, "portal-compose", compose[0], [
      ...compose.slice(1),
      "-p",
      options.composeProject ?? "sjtu-portal-dev-fake",
      "-f",
      "compose.dev.yaml",
      "--profile",
      "portal-fake",
      "up",
      "-d",
      "portal-fake-db",
    ]);
    await waitForPostgres(config.provisioningDbUrl, 60_000, signal);
    client = await lockPortalDatabase(config.provisioningDbUrl);
    client.on("error", portalProcess.reportFailure);
    for (const [workspace, script] of [
      ["@sjtu-knowledge/provisioning-core", "build"],
      ["@sjtu-knowledge/weknora-sdk", "build"],
      ["@sjtu-knowledge/frontend-utils", "build"],
      ["@sjtu-knowledge/provisioning-core", "db:migrate"],
      ["@sjtu-knowledge/provisioning-web", "codegen"],
    ]) {
      await runSetupStep(config, signal, `portal-${script}`, "pnpm", [
        "--filter",
        workspace,
        "run",
        script,
      ]);
    }
    signal.throwIfAborted();
    const { canvas, weknora, controlToken } = await startFakeUpstreams(config, fakes);
    // A fresh checkout has no core dist yet; load its schema/vault only after build.
    const { createPortalWorld } = await import("./portal-world.ts");
    const world = createPortalWorld(config, client, { canvas, weknora, controlToken });
    await world.initialize();
    signal.throwIfAborted();
    await portalProcess.start();
    const executeAction: PortalControlOptions["execute"] = async (action, output, actionSignal) => {
      switch (action.type) {
        case "command":
          await runPortalCommand(
            config,
            action.command,
            output,
            AbortSignal.any([signal, actionSignal]),
          );
          output(
            "\n后台任务已结束，但仍可能有课程处理失败。请到 Portal 管理员页面查看课程状态和失败记录。\n",
          );
          return;
        case "reset":
          // Quiesce real Portal writes before replacing database and fake state.
          await portalProcess.stop();
          await world.reset(action.mode);
          await portalProcess.start();
          return;
        case "login":
          return world.login(action.role);
        case "drop-student":
          await world.dropStudent(action.courseId);
          return;
        case "fail-next-provision":
          await world.failNextProvision();
          return;
      }
    };
    control = await startPortalControl({
      port: config.controlPort,
      page: { portalOrigin: config.portalOrigin },
      state: world.state,
      execute: executeAction,
    });
    signal.throwIfAborted();
    process.stdout.write(
      [
        `Console: ${control.origin}`,
        `Portal: ${config.portalOrigin}`,
        `Logs: ${config.logDir}`,
        `Database: provisioning_dev_fake (127.0.0.1:${config.dbPort}; persistent, never dropped)`,
        world.state().reason,
        "Commands affect the entire sandbox; no automatic watch.",
        "Ctrl+C stops Portal, control and fakes; PostgreSQL/volume remain. Restart requires explicit reset.",
        "",
      ].join("\n"),
    );
    return { config, exited: portalProcess.exited, stopped, close: closeSandbox };
  } catch (error) {
    await closeSandbox();
    throw error;
  }
}

async function main() {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  let sandbox: Awaited<ReturnType<typeof startDevPortal>> | undefined;
  try {
    sandbox = await startDevPortal({ signal: controller.signal });
    await Promise.race([sandbox.exited, sandbox.stopped]);
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    controller.abort();
    await sandbox?.close();
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
