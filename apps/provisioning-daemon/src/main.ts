import { existsSync } from "node:fs";
import { loadBootstrapSpec, runBootstrap } from "./bootstrap.ts";
import { CanvasAdminClient } from "./canvas/admin.ts";
import { runRetentionLoop } from "./cleanup/loop.ts";
import {
  type RetentionCounts,
  type RetentionPolicy,
  runRetentionCleanup,
} from "./cleanup/retention.ts";
import { type CliDeps, CliUsageError, runCli, SUBCOMMANDS } from "./cli.ts";
import { loadConfig } from "./config.ts";
import { runDlqReplay } from "./dlq/replay.ts";
import { createLogger } from "./logger.ts";
import { buildAuthorizeUrl, runTerminalGrant } from "./oauth-login.ts";
import { runProvisionPending } from "./pipeline/provision.ts";
import { runRosterSweep } from "./roster/sweep.ts";
import { buildDeps } from "./server/backends.ts";
import { type TraceSink, traceDeps } from "./server/trace.ts";
import { runWatch } from "./watch.ts";

/** Every subcommand except watch, which never terminates on its own. */
const DRY_RUN_SUBCOMMANDS = SUBCOMMANDS.filter((subcommand) => subcommand !== "watch");

async function main(): Promise<void> {
  const envFile = process.env.ENV_FILE ?? ".env";
  if (existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
  const config = loadConfig(process.env);
  const logger = createLogger(config.logLevel, config.logPretty);
  if (config.storage === "memory") {
    logger.warn("running with in-memory dev storage; state is lost on restart");
  }
  const { deps, close } = buildDeps(config, (query, params) =>
    logger.debug({ event: "db.query", query, params }),
  );
  const controller = new AbortController();
  process.on("SIGINT", () => controller.abort());
  process.on("SIGTERM", () => controller.abort());

  const args = process.argv.slice(2);
  const dryRun = args[0] === "--dry-run";
  let dryRunNotes = 0;
  const dryRunSink: TraceSink = {
    debug: () => {},
    info: (line) => {
      dryRunNotes += 1;
      // biome-ignore lint/suspicious/noConsole: dry-run trace is intentional
      console.log(`[dry-run] ${line}`);
    },
  };
  const realSink: TraceSink = {
    debug: (line) => logger.debug(line),
    info: (line) => logger.info(line),
  };
  const runDeps = dryRun ? traceDeps(deps, dryRunSink, true) : traceDeps(deps, realSink, false);
  const retentionPolicy: RetentionPolicy = {
    leftEnrollmentRetentionDays: config.leftEnrollmentRetentionDays,
    rosterLogRetentionDays: config.rosterLogRetentionDays,
    tokenRetentionDays: config.tokenRetentionDays,
    dlqRetentionDays: config.dlqRetentionDays,
  };
  const logRetentionCounts = (counts: RetentionCounts): void => {
    logger.info({ event: "retention.cleanup", ...counts }, "retention-cleanup finished");
  };
  const cliDeps: CliDeps = {
    watch: () =>
      runWatch(runDeps, {
        pollIntervalMs: config.provisionPollIntervalMs,
        sweepIntervalHours: config.rosterSweepIntervalHours,
        dlqReplayIntervalMs: config.dlqReplayIntervalMs,
        dlqBackoff: {
          baseBackoffMs: config.dlqBaseBackoffMs,
          maxRetries: config.dlqMaxRetries,
        },
        managementRetry: {
          maxAttempts: config.managementMaxAttempts,
          baseBackoffMs: config.managementBaseBackoffMs,
          maxBackoffMs: config.managementMaxBackoffMs,
        },
        signal: controller.signal,
        healthPort: config.healthPort,
      }),
    provisionPending: () => runProvisionPending(runDeps),
    rosterSweep: () => runRosterSweep(runDeps),
    dlqReplay: () =>
      runDlqReplay(runDeps, {
        baseBackoffMs: config.dlqBaseBackoffMs,
        maxRetries: config.dlqMaxRetries,
      }),
    retentionCleanup: async (loop) => {
      if (loop) {
        await runRetentionLoop(runDeps, retentionPolicy, {
          intervalMs: config.retentionCleanupIntervalSeconds * 1000,
          signal: controller.signal,
          healthPort: config.healthPort,
          onPass: logRetentionCounts,
          onError: (error) => logger.error({ event: "retention.cleanup" }, error.message),
        });
        return;
      }
      logRetentionCounts(await runRetentionCleanup(runDeps, retentionPolicy));
    },
    bootstrapCanvas: async (specPath) => {
      if (specPath === "") {
        throw new Error("usage: provisioning-daemon bootstrap-canvas <spec-file.json>");
      }
      const spec = await loadBootstrapSpec(specPath);
      if (dryRun) {
        const enrollments = spec.courses.reduce(
          (total, course) => total + course.teachers.length + course.students.length,
          0,
        );
        // biome-ignore lint/suspicious/noConsole: dry-run plan is intentional
        console.log(
          `[dry-run] would ensure ${spec.users.length} users, ${(spec.terms ?? []).length} terms, ${spec.courses.length} courses, and ${enrollments} enrollments from ${specPath}`,
        );
        return;
      }
      if (config.canvasAdminToken === "") {
        throw new Error("CANVAS_ADMIN_TOKEN is required for bootstrap-canvas");
      }
      const summary = await runBootstrap(
        new CanvasAdminClient(config.canvasBaseUrl, config.canvasAdminToken),
        spec,
      );
      logger.info(
        `bootstrapped ${summary.users.length} users, ${summary.courses.length} courses, and ${summary.terms.length} terms`,
      );
    },
    grant: async (courseId, teacherEmail) => {
      if (!Number.isSafeInteger(courseId) || courseId <= 0 || teacherEmail === undefined) {
        throw new Error("usage: provisioning-daemon grant <courseId> <teacherEmail>");
      }
      if (dryRun) {
        const url = buildAuthorizeUrl(
          config.canvasBaseUrl,
          config.canvasClientId,
          config.canvasOauthRedirectUri,
          config.canvasOauthScopes,
        );
        // biome-ignore lint/suspicious/noConsole: dry-run plan is intentional
        console.log(`[dry-run] would open ${url}`);
        // biome-ignore lint/suspicious/noConsole: dry-run plan is intentional
        console.log(
          `[dry-run] would exchange the pasted code and record a pending grant for course ${courseId} (${teacherEmail})`,
        );
        return;
      }
      await runTerminalGrant(deps, {
        baseUrl: config.canvasBaseUrl,
        clientId: config.canvasClientId,
        redirectUri: config.canvasOauthRedirectUri,
        scopes: config.canvasOauthScopes,
        courseId,
        teacherEmail,
      });
    },
  };
  try {
    if (dryRun) {
      if (!(DRY_RUN_SUBCOMMANDS as readonly string[]).includes(args[1] ?? "")) {
        throw new CliUsageError(
          `--dry-run is only supported for ${DRY_RUN_SUBCOMMANDS.join(", ")}`,
        );
      }
      if (args[1] === "retention-cleanup" && args.includes("--loop")) {
        throw new CliUsageError("--dry-run cannot be combined with retention-cleanup --loop");
      }
    }
    const subcommand = args[dryRun ? 1 : 0];
    if (subcommand !== undefined) {
      logger.info(`running ${subcommand}${dryRun ? " (dry-run)" : ""}`);
    }
    process.exitCode = await runCli(args.slice(dryRun ? 1 : 0), cliDeps);
    if (subcommand !== undefined) {
      logger.info(`finished ${subcommand}`);
    }
    if (dryRun) {
      // biome-ignore lint/suspicious/noConsole: dry-run summary is intentional
      console.log(`[dry-run] ${dryRunNotes} operations planned, no changes applied`);
    }
  } catch (error) {
    logger.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  } finally {
    await close();
  }
}

await main();
