export const SUBCOMMANDS = [
  "watch",
  "provision-pending",
  "roster-sweep",
  "dlq-replay",
  "retention-cleanup",
  "bootstrap-canvas",
  "grant",
] as const;

export type CliSubcommand = (typeof SUBCOMMANDS)[number];

/** Runners for each subcommand; the composition root wires them to the daemon. */
export interface CliDeps {
  watch: () => Promise<void>;
  provisionPending: () => Promise<void>;
  rosterSweep: () => Promise<void>;
  dlqReplay: () => Promise<void>;
  /** Run one retention pass, or the self-scheduling loop when loop is true. */
  retentionCleanup: (loop: boolean) => Promise<void>;
  bootstrapCanvas: (specPath: string) => Promise<void>;
  grant: (courseId: number, teacherEmail: string) => Promise<void>;
}

/** Thrown for a missing or unknown subcommand. */
export class CliUsageError extends Error {}

function isSubcommand(value: string): value is CliSubcommand {
  return (SUBCOMMANDS as readonly string[]).includes(value);
}

/** Parse `retention-cleanup` arguments; only the optional `--loop` flag exists. */
function parseRetentionLoop(args: readonly string[]): boolean {
  if (args.length === 0) return false;
  if (args.length === 1 && args[0] === "--loop") return true;
  throw new CliUsageError(`retention-cleanup: unexpected arguments: ${args.join(" ")}`);
}

/**
 * Dispatch the first argument to its runner, passing the remaining arguments
 * through. Returns the process exit code for a successful dispatch and
 * rejects with CliUsageError otherwise.
 */
export async function runCli(argv: readonly string[], deps: CliDeps): Promise<number> {
  const [subcommand, ...args] = argv;
  if (subcommand === undefined) {
    throw new CliUsageError(
      "usage: provisioning-daemon [--dry-run] <watch | provision-pending | roster-sweep | dlq-replay | retention-cleanup [--loop] | bootstrap-canvas <spec> | grant <courseId> <teacherEmail>>",
    );
  }
  if (!isSubcommand(subcommand)) {
    throw new CliUsageError(`unknown subcommand: ${subcommand}`);
  }
  const runner: Record<CliSubcommand, (args: string[]) => Promise<void>> = {
    watch: () => deps.watch(),
    "provision-pending": () => deps.provisionPending(),
    "roster-sweep": () => deps.rosterSweep(),
    "dlq-replay": () => deps.dlqReplay(),
    "retention-cleanup": (args) => deps.retentionCleanup(parseRetentionLoop(args)),
    "bootstrap-canvas": (args) => deps.bootstrapCanvas(args[0] ?? ""),
    grant: (args) => deps.grant(Number(args[0]), args[1]),
  };
  await runner[subcommand](args);
  return 0;
}
