import { mkdir } from "node:fs/promises";
import path from "node:path";
import { startProcess, stopProcess } from "../harness/exec.ts";
import type { DevPortalConfig } from "./portal-config.ts";
import { assertPortalSandboxDatabase } from "./portal-config.ts";
import { PORTAL_COMMANDS, type PortalCommand } from "./portal-protocol.ts";

/** Map the fixed browser whitelist to argv; callers cannot supply arguments. */
export function portalCommandArgs(command: string): string[] {
  if (!(PORTAL_COMMANDS as readonly string[]).includes(command)) {
    throw new Error("Unsupported sandbox daemon command");
  }
  return ["src/main.ts", "--mode", "dev", command];
}

/** Run one whitelisted daemon command while preserving its complete per-run log. */
export async function runPortalCommand(
  config: Pick<DevPortalConfig, "repoRoot" | "logDir" | "daemonEnv" | "provisioningDbUrl">,
  command: PortalCommand,
  output: (text: string) => void,
  signal: AbortSignal,
  timeoutMs = 180_000,
): Promise<void> {
  assertPortalSandboxDatabase(config.provisioningDbUrl);
  if (
    config.daemonEnv.DATABASE_URL !== config.provisioningDbUrl ||
    config.daemonEnv.STORAGE !== "postgres" ||
    config.daemonEnv.NODE_ENV !== "development"
  ) {
    throw new Error("Unsafe sandbox daemon environment");
  }
  signal.throwIfAborted();
  const args = portalCommandArgs(command);
  await mkdir(config.logDir, { recursive: true });
  signal.throwIfAborted();
  const handle = startProcess(`portal-${command}`, process.execPath, args, {
    cwd: path.join(config.repoRoot, "apps", "provisioning-daemon"),
    env: config.daemonEnv,
    logDir: config.logDir,
    recordState: false,
    onOutput: output,
  });
  output(`Log: ${handle.logPath}\nDaemon PID: ${handle.pid}\n`);
  let rejectStop: (error: Error) => void = () => {};
  const stopped = new Promise<never>((_resolve, reject) => {
    rejectStop = reject;
  });
  const abort = () => rejectStop(new Error("Sandbox command interrupted"));
  const timer = setTimeout(() => rejectStop(new Error("Sandbox command timed out")), timeoutMs);
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  try {
    const code = await Promise.race([handle.exitCode, stopped]);
    if (code !== 0) throw new Error(`Daemon exited with code ${code}`);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    await stopProcess(handle, 1000);
  }
}
