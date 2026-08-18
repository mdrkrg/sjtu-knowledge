import { existsSync } from "node:fs";
import { loadBootstrapSpec, runBootstrap } from "./bootstrap.ts";
import { CanvasAdminClient } from "./canvas/admin.ts";
import { type CliDeps, runCli } from "./cli.ts";
import { loadConfig } from "./config.ts";
import { runDlqReplay } from "./dlq/replay.ts";
import { recordGrant } from "./grant.ts";
import { runProvisionPending } from "./pipeline/provision.ts";
import { runRosterSweep } from "./roster/sweep.ts";
import { buildDeps } from "./server/backends.ts";
import { runWatch } from "./watch.ts";

async function main(): Promise<void> {
  const envFile = process.env.ENV_FILE ?? ".env";
  if (existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
  const config = loadConfig(process.env);
  if (config.storage === "memory") {
    // biome-ignore lint/suspicious/noConsole: startup notice is intentional
    console.warn("running with in-memory dev storage; state is lost on restart");
  }
  const deps = buildDeps(config);
  const controller = new AbortController();
  process.on("SIGINT", () => controller.abort());
  process.on("SIGTERM", () => controller.abort());
  const cliDeps: CliDeps = {
    watch: () =>
      runWatch(deps, {
        pollIntervalMs: config.provisionPollIntervalMs,
        sweepIntervalHours: config.rosterSweepIntervalHours,
        signal: controller.signal,
      }),
    provisionPending: () => runProvisionPending(deps),
    rosterSweep: () => runRosterSweep(deps),
    dlqReplay: () =>
      runDlqReplay(deps, {
        baseBackoffMs: config.dlqBaseBackoffMs,
        maxRetries: config.dlqMaxRetries,
      }),
    bootstrapCanvas: async (specPath) => {
      if (specPath === "") {
        throw new Error("usage: provisioning-daemon bootstrap-canvas <spec-file.json>");
      }
      if (config.canvasAdminToken === "") {
        throw new Error("CANVAS_ADMIN_TOKEN is required for bootstrap-canvas");
      }
      const spec = await loadBootstrapSpec(specPath);
      const summary = await runBootstrap(
        new CanvasAdminClient(config.canvasBaseUrl, config.canvasAdminToken),
        spec,
      );
      // biome-ignore lint/suspicious/noConsole: fixture summary is intentional
      console.log(
        `bootstrapped ${summary.users.length} users and ${summary.courses.length} courses`,
      );
    },
    grant: async (courseId, teacherEmail) => {
      if (!Number.isSafeInteger(courseId) || courseId <= 0 || teacherEmail === undefined) {
        throw new Error("usage: provisioning-daemon grant <courseId> <teacherEmail>");
      }
      if (config.grantAccessToken === "" || config.grantRefreshToken === "") {
        throw new Error("CANVAS_ACCESS_TOKEN and CANVAS_REFRESH_TOKEN are required for grant");
      }
      await recordGrant(deps, {
        courseId,
        teacherEmail,
        teacherSisUserId: null,
        accessToken: config.grantAccessToken,
        refreshToken: config.grantRefreshToken,
      });
    },
  };
  try {
    process.exitCode = await runCli(process.argv.slice(2), cliDeps);
  } catch (error) {
    // biome-ignore lint/suspicious/noConsole: CLI error reporting is intentional
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

await main();
