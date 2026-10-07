import { existsSync } from "node:fs";
import { loadBootstrapSpec, runBootstrap } from "./bootstrap.ts";
import { CanvasAdminClient } from "./canvas/admin.ts";
import { runRetentionLoop } from "./cleanup/loop.ts";
import {
  type RetentionCounts,
  type RetentionPolicy,
  runRetentionCleanup,
} from "./cleanup/retention.ts";
import { type CliDeps, type CliInvocation, dispatchCli, parseCliArgs } from "./cli.ts";
import { type DaemonConfig, loadConfig } from "./config.ts";
import type { DaemonDeps } from "./deps.ts";
import { runDlqReplay } from "./dlq/replay.ts";
import { createLogger } from "./logger.ts";
import { buildAuthorizeUrl, runTerminalGrant } from "./oauth-login.ts";
import { runProvisionPending } from "./pipeline/provision.ts";
import { runPollOnce } from "./poll.ts";
import { runRosterSweep } from "./roster/sweep.ts";
import { buildDeps } from "./server/backends.ts";
import { type TraceSink, traceDeps } from "./server/trace.ts";
import { runWatch } from "./watch.ts";

interface RuntimeCliOptions {
  config: DaemonConfig;
  deps: DaemonDeps;
  runDeps: DaemonDeps;
  logger: ReturnType<typeof createLogger>;
  signal: AbortSignal;
  dryRun: boolean;
}

async function bootstrapCanvas(specPath: string, options: RuntimeCliOptions): Promise<void> {
  const { config, logger, dryRun } = options;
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
}

async function grantCourse(
  courseId: number,
  teacherEmail: string,
  options: RuntimeCliOptions,
): Promise<void> {
  const { config, deps, dryRun } = options;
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
}

/** Build command runners after argv and environment validation have completed. */
function createRuntimeCliDeps(options: RuntimeCliOptions): CliDeps {
  const { config, runDeps, logger, signal } = options;
  const retentionPolicy: RetentionPolicy = {
    leftEnrollmentRetentionDays: config.leftEnrollmentRetentionDays,
    rosterLogRetentionDays: config.rosterLogRetentionDays,
    tokenRetentionDays: config.tokenRetentionDays,
    dlqRetentionDays: config.dlqRetentionDays,
  };
  const logRetentionCounts = (counts: RetentionCounts): void => {
    logger.info({ event: "retention.cleanup", ...counts }, "retention-cleanup finished");
  };
  const managementRetry = {
    maxAttempts: config.managementMaxAttempts,
    baseBackoffMs: config.managementBaseBackoffMs,
    maxBackoffMs: config.managementMaxBackoffMs,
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
        managementRetry,
        signal,
        healthPort: config.healthPort,
      }),
    pollOnce: () => runPollOnce(runDeps, managementRetry),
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
          signal,
          healthPort: config.healthPort,
          onPass: logRetentionCounts,
          onError: (error) => logger.error({ event: "retention.cleanup" }, error.message),
        });
        return;
      }
      logRetentionCounts(await runRetentionCleanup(runDeps, retentionPolicy));
    },
    bootstrapCanvas: (specPath) => bootstrapCanvas(specPath, options),
    grant: (courseId, teacherEmail) => grantCourse(courseId, teacherEmail, options),
  };
  return cliDeps;
}

/** Parse argv without touching runtime configuration or external dependencies. */
function readInvocation(): CliInvocation | undefined {
  try {
    return parseCliArgs(process.argv.slice(2));
  } catch (error) {
    // biome-ignore lint/suspicious/noConsole: usage failures happen before logging is configured
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
    return undefined;
  }
}

async function main(): Promise<void> {
  const invocation = readInvocation();
  if (!invocation) return;

  const { mode, dryRun, subcommand } = invocation;
  const envFile = process.env.ENV_FILE ?? ".env";
  if (existsSync(envFile)) process.loadEnvFile(envFile);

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

  let dryRunNotes = 0;
  const runDeps = (() => {
    const sink: TraceSink = dryRun
      ? {
          debug: () => {},
          info: (line) => {
            dryRunNotes += 1;
            // biome-ignore lint/suspicious/noConsole: dry-run trace is intentional
            console.log(`[dry-run] ${line}`);
          },
        }
      : {
          debug: (line) => logger.debug(line),
          info: (line) => logger.info(line),
        };
    return traceDeps(deps, sink, dryRun);
  })();
  const cliDeps = createRuntimeCliDeps({
    config,
    deps,
    runDeps,
    logger,
    signal: controller.signal,
    dryRun,
  });

  try {
    logger.info({ mode }, `running ${subcommand}${dryRun ? " (dry-run)" : ""}`);
    process.exitCode = await dispatchCli(invocation, cliDeps);
    logger.info({ mode }, `finished ${subcommand}`);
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
