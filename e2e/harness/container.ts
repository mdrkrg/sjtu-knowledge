import type { E2eConfig } from "./config";
import {
  type ProcessHandle,
  recordStartedContainer,
  run,
  startProcess,
  stopProcessGroup,
} from "./exec.ts";

/**
 * Image-mode container runtime. Containers join the host network namespace so
 * they reach the compose test databases and the fakes on 127.0.0.1 and bind
 * their own ports directly, mirroring how the source-mode dev servers run.
 */

let commandCache: Promise<string[]> | undefined;

/** Resolve the container runtime: an override, else docker, else podman. */
export function resolveContainerCommand(config: E2eConfig): Promise<string[]> {
  commandCache ??= (async () => {
    const override = process.env.LTI_E2E_CONTAINER_COMMAND?.trim();
    if (override) return override.split(/\s+/);
    const candidates = [["docker"], ["podman"]];
    for (const candidate of candidates) {
      try {
        await run(candidate[0], [...candidate.slice(1), "version"], {
          cwd: config.repoRoot,
          timeoutMs: 15_000,
        });
        return candidate;
      } catch {
        // Try the next provider.
      }
    }
    throw new Error(
      "no container runtime found; install docker or podman, or set LTI_E2E_CONTAINER_COMMAND",
    );
  })();
  return commandCache;
}

/** Render only the defined env entries as `--env KEY=VALUE` flags. */
function envFlags(env: NodeJS.ProcessEnv): string[] {
  const flags: string[] = [];
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    flags.push("--env", `${key}=${value}`);
  }
  return flags;
}

function containerName(name: string): string {
  return `${name.replace(/[^a-zA-Z0-9_.-]/g, "-")}-${Date.now()}`;
}

/** `run` argv shared by the background and run-once container invocations. */
function containerRunArgs(options: {
  image: string;
  args?: string[];
  env?: NodeJS.ProcessEnv;
  name?: string;
}): string[] {
  return [
    "run",
    "--rm",
    ...(options.name ? ["--name", options.name] : []),
    "--network",
    "host",
    ...envFlags(options.env ?? {}),
    options.image,
    ...(options.args ?? []),
  ];
}

/** Start a container in the background; the returned handle stops it. */
export async function startContainerRun(
  config: E2eConfig,
  options: {
    name: string;
    image: string;
    args?: string[];
    env?: NodeJS.ProcessEnv;
    logDir: string;
  },
): Promise<ProcessHandle> {
  const command = await resolveContainerCommand(config);
  const name = containerName(options.name);
  const argv = [...command.slice(1), ...containerRunArgs({ ...options, name })];
  const handle = startProcess(options.name, command[0], argv, {
    cwd: config.repoRoot,
    logDir: options.logDir,
  });
  recordStartedContainer(options.logDir, name);
  handle.stop = async () => {
    await removeContainer(config, name);
    await stopProcessGroup(handle.pid);
  };
  return handle;
}

/** Run a container to completion (migrations, run-once daemon commands). */
export async function runContainerOnce(
  config: E2eConfig,
  options: { image: string; args: string[]; env?: NodeJS.ProcessEnv; timeoutMs?: number },
): Promise<string> {
  const command = await resolveContainerCommand(config);
  return run(command[0], [...command.slice(1), ...containerRunArgs(options)], {
    cwd: config.repoRoot,
    timeoutMs: options.timeoutMs ?? 180_000,
  });
}

/** Best effort: a missing runtime or an already-gone container must not abort teardown. */
async function removeContainer(config: E2eConfig, name: string): Promise<void> {
  try {
    const command = await resolveContainerCommand(config);
    await run(command[0], [...command.slice(1), "rm", "--force", name], {
      cwd: config.repoRoot,
      timeoutMs: 30_000,
    });
  } catch {
    // Nothing to remove.
  }
}

/** Best-effort removal of leaked containers recorded by the specs. */
export async function removeContainers(config: E2eConfig, names: string[]): Promise<void> {
  if (names.length === 0) return;
  for (const name of names) await removeContainer(config, name);
}
