import { type ChildProcess, execFile, spawn } from "node:child_process";
import { createWriteStream, existsSync, readFileSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { Client } from "pg";

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** Run a command to completion; reject with the tail of its output on failure. */
export function run(command: string, args: string[], options: RunOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        cwd: options.cwd,
        env: options.env,
        timeout: options.timeoutMs ?? 120_000,
        signal: options.signal,
        maxBuffer: 32 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error) {
          const tail = [stdout, stderr]
            .filter((part) => part.trim().length > 0)
            .join("\n")
            .split("\n")
            .slice(-30)
            .join("\n");
          reject(new Error(`${command} ${args.join(" ")} failed: ${error.message}\n${tail}`));
          return;
        }
        resolve(stdout);
      },
    );
  });
}

/** Shared provider discovery for the LTI rig and the local Web entry. */
export async function resolveComposeCommand(
  override?: string,
  options: RunOptions = {},
): Promise<string[]> {
  options.signal?.throwIfAborted();
  if (override?.trim()) return override.trim().split(/\s+/u);
  for (const candidate of [
    ["docker", "compose"],
    ["podman", "compose"],
  ]) {
    try {
      await run(candidate[0], [...candidate.slice(1), "version", "--short"], {
        ...options,
        timeoutMs: 15_000,
      });
      return candidate;
    } catch {
      options.signal?.throwIfAborted();
    }
  }
  throw new Error(
    "no compose provider found; install Docker/Podman Compose or configure a command override",
  );
}

export interface ProcessHandle {
  name: string;
  pid: number;
  logPath: string;
  exitCode: Promise<number | null>;
  /**
   * Set when the handle represents a container instead of a local process:
   * stopping it removes the container (and then the runtime client group).
   */
  stop?: () => Promise<void>;
}

/**
 * Start a long-lived process as its own process group (detached) so teardown
 * can kill the whole tree (dev servers spawn children). Output goes to a log
 * file under the e2e test-results directory.
 */
export function startProcess(
  name: string,
  command: string,
  args: string[],
  options: {
    cwd: string;
    env?: NodeJS.ProcessEnv;
    logDir: string;
    recordState?: boolean;
    onOutput?: (text: string) => void;
  },
): ProcessHandle {
  // A run may start several instances of the same app (spec beforeAll
  // hooks); unique names keep each instance's log intact.
  const logPath = path.join(options.logDir, `${name}-${Date.now()}.log`);
  const log = createWriteStream(logPath, { mode: 0o600 });
  const child: ChildProcess = spawn(command, args, {
    cwd: options.cwd,
    env: options.env,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let failure: Error | undefined;
  child.on("error", (error) => {
    failure = error;
  });
  log.on("error", (error) => {
    failure = error;
    if (child.pid) signalGroup(child.pid, "SIGKILL");
  });
  child.once("exit", () => {
    // Do not wait forever for pipes inherited by orphaned grandchildren.
    if (child.pid) signalGroup(child.pid, "SIGKILL");
  });
  const exitCode = new Promise<number | null>((resolve, reject) => {
    child.once("close", (code) => {
      if (log.destroyed) {
        if (failure) reject(failure);
        else resolve(code);
      } else
        log.end(() => {
          if (failure) reject(failure);
          else resolve(code);
        });
    });
  });
  // Callers may register readiness races just after spawn; observe early failures.
  void exitCode.catch(() => {});
  if (!child.pid) throw new Error(`failed to start ${name}: ${command} ${args.join(" ")}`);
  for (const stream of [child.stdout, child.stderr]) {
    if (!stream) continue;
    stream.setEncoding("utf8");
    if (options.onOutput) stream.on("data", options.onOutput);
    stream.pipe(log, { end: false });
  }
  if (options.recordState !== false) recordStartedProcess(options.logDir, child.pid);
  return { name, pid: child.pid, logPath, exitCode };
}

/**
 * Append every started pid to the harness state file so global teardown can
 * kill leaked dev servers even when a beforeAll times out before the handle
 * is returned to its caller.
 */
function recordStartedProcess(logDir: string, pid: number): void {
  updateHarnessState(logDir, (state) => {
    state.pids = [...new Set([...(state.pids ?? []), pid])];
  });
}

export interface HarnessState {
  webPid?: number;
  pids?: number[];
  /** Container names started in image mode; removed by global teardown. */
  containers?: string[];
}

export function harnessStatePath(logDir: string): string {
  return path.join(logDir, "..", "harness-state.json");
}

/** Read-modify-write the shared harness state file. */
export function updateHarnessState(logDir: string, mutate: (state: HarnessState) => void): void {
  const statePath = harnessStatePath(logDir);
  const state = existsSync(statePath)
    ? (JSON.parse(readFileSync(statePath, "utf8")) as HarnessState)
    : {};
  mutate(state);
  writeFileSync(statePath, JSON.stringify(state, null, 2));
}

/** Record a container name so global teardown can remove it if it leaks. */
export function recordStartedContainer(logDir: string, name: string): void {
  updateHarnessState(logDir, (state) => {
    state.containers = [...new Set([...(state.containers ?? []), name])];
  });
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    // Already gone; nothing to do.
  }
}

function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Stop a detached process group by pid alone (no exit promise available). */
export async function stopProcessGroup(pid: number, graceMs = 5000): Promise<void> {
  signalGroup(pid, "SIGTERM");
  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline && groupAlive(pid)) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (groupAlive(pid)) signalGroup(pid, "SIGKILL");
  // Give the group a moment to fully disappear before the run ends.
  await new Promise((resolve) => setTimeout(resolve, 200));
}

/** Stop a detached process group: SIGTERM, then always SIGKILL the group. */
export async function stopProcess(handle: ProcessHandle, graceMs = 5000): Promise<void> {
  // Container handles own a teardown that removes the container; the runtime
  // client group is already handled there.
  if (handle.stop) {
    await handle.stop();
    return;
  }
  signalGroup(handle.pid, "SIGTERM");
  const exited = await Promise.race([
    handle.exitCode.then(
      () => true,
      () => true,
    ),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), graceMs)),
  ]);
  // The group leader (pnpm) may exit while dev-server workers
  // survive; escalate unconditionally so nothing is left listening.
  signalGroup(handle.pid, "SIGKILL");
  if (!exited) await handle.exitCode.catch(() => undefined);
  // The leader can close before killed workers release their listening sockets.
  const deadline = Date.now() + 250;
  while (Date.now() < deadline && groupAlive(handle.pid)) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Fail loudly when a port is taken; the dev server might otherwise select another one. */
export async function ensurePortAvailable(port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", (error) =>
      reject(new Error(`port ${port} is already in use; refusing to start (${error.message})`)),
    );
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve()));
  });
}

/** Poll until any HTTP response comes back (the server may not be healthy yet). */
export async function waitForUrl(
  url: string,
  timeoutMs: number,
  label: string,
  signal?: AbortSignal,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown = null;
  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    try {
      const timeout = AbortSignal.timeout(2000);
      const response = await fetch(url, {
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      });
      if (response.status < 600) return;
      lastError = new Error(`status ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${label} did not accept connections at ${url}: ${String(lastError)}`);
}

/** Poll PostgreSQL until it accepts a connection or the deadline expires. */
export async function waitForPostgres(
  url: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown = null;
  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    const client = new Client({ connectionString: url });
    try {
      await client.connect();
      await client.end();
      return;
    } catch (error) {
      lastError = error;
      await client.end().catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw new Error(`postgres at ${sanitizeUrl(url)} not reachable: ${String(lastError)}`);
}

/** Strip credentials before a URL ends up in an error message. */
export function sanitizeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.password) parsed.password = "***";
    if (parsed.username && parsed.username !== "postgres") parsed.username = "***";
    return parsed.href;
  } catch {
    return url;
  }
}
