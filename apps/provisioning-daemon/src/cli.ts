export type CliMode = "prod" | "dev";

/** Command availability only; database and upstream isolation come from configuration. */
export const CLI_COMMANDS = {
  watch: { modes: ["prod", "dev"], dryRun: false },
  "poll-once": { modes: ["dev"], dryRun: true },
  "provision-pending": { modes: ["prod", "dev"], dryRun: true },
  "roster-sweep": { modes: ["prod", "dev"], dryRun: true },
  "dlq-replay": { modes: ["prod", "dev"], dryRun: true },
  "retention-cleanup": { modes: ["prod", "dev"], dryRun: true },
  "bootstrap-canvas": { modes: ["dev"], dryRun: true },
  grant: { modes: ["dev"], dryRun: true },
} as const satisfies Record<string, { modes: readonly CliMode[]; dryRun: boolean }>;

export type CliSubcommand = keyof typeof CLI_COMMANDS;

export interface CliInvocation {
  mode: CliMode;
  dryRun: boolean;
  subcommand: CliSubcommand;
  args: readonly string[];
}

/** Runners for each subcommand; the composition root wires them to the daemon. */
export interface CliDeps {
  watch: () => Promise<void>;
  pollOnce: () => Promise<void>;
  provisionPending: () => Promise<void>;
  rosterSweep: () => Promise<void>;
  dlqReplay: () => Promise<void>;
  /** Run one retention pass, or the self-scheduling loop when loop is true. */
  retentionCleanup: (loop: boolean) => Promise<void>;
  bootstrapCanvas: (specPath: string) => Promise<void>;
  grant: (courseId: number, teacherEmail: string) => Promise<void>;
}

/** Thrown for an invalid command, mode, flag combination or argument. */
export class CliUsageError extends Error {}

function isSubcommand(value: string): value is CliSubcommand {
  return Object.hasOwn(CLI_COMMANDS, value);
}

/** Parse `retention-cleanup` arguments; only the optional `--loop` flag exists. */
function parseRetentionLoop(args: readonly string[]): boolean {
  if (args.length === 0) return false;
  if (args.length === 1 && args[0] === "--loop") return true;
  throw new CliUsageError(`retention-cleanup: unexpected arguments: ${args.join(" ")}`);
}

function parseGlobalOptions(argv: readonly string[]): {
  mode: CliMode;
  dryRun: boolean;
  nextIndex: number;
} {
  let mode: CliMode = "prod";
  let modeSpecified = false;
  let dryRun = false;
  let nextIndex = 0;
  while (argv[nextIndex]?.startsWith("--")) {
    const flag = argv[nextIndex++];
    if (flag === "--mode" && !modeSpecified) {
      const value = argv[nextIndex++];
      if (value !== "prod" && value !== "dev") {
        throw new CliUsageError("--mode must be prod or dev");
      }
      mode = value;
      modeSpecified = true;
    } else if (flag === "--dry-run" && !dryRun) {
      dryRun = true;
    } else {
      throw new CliUsageError(`unknown or repeated global option: ${flag}`);
    }
  }
  return { mode, dryRun, nextIndex };
}

function validateSubcommandArgs(
  subcommand: CliSubcommand,
  args: readonly string[],
  dryRun: boolean,
): void {
  if (subcommand === "retention-cleanup") {
    if (parseRetentionLoop(args) && dryRun) {
      throw new CliUsageError("--dry-run cannot be combined with retention-cleanup --loop");
    }
    return;
  }
  if (subcommand === "bootstrap-canvas") {
    if (args.length !== 1 || !args[0] || args[0].startsWith("-")) {
      throw new CliUsageError(
        "usage: provisioning-daemon --mode dev bootstrap-canvas <spec-file.json>",
      );
    }
    return;
  }
  if (subcommand === "grant") {
    if (
      args.length !== 2 ||
      !/^\d+$/u.test(args[0]) ||
      !Number.isSafeInteger(Number(args[0])) ||
      Number(args[0]) <= 0 ||
      !args[1] ||
      args[1].startsWith("-")
    ) {
      throw new CliUsageError(
        "usage: provisioning-daemon --mode dev grant <courseId> <teacherEmail>",
      );
    }
    return;
  }
  if (args.length !== 0) {
    throw new CliUsageError(`${subcommand}: unexpected arguments: ${args.join(" ")}`);
  }
}

/** Pure validation: call before loading environment files or creating runtime dependencies. */
export function parseCliArgs(argv: readonly string[]): CliInvocation {
  const { mode, dryRun, nextIndex } = parseGlobalOptions(argv);
  const subcommand = argv[nextIndex];
  const args = argv.slice(nextIndex + 1);
  if (subcommand === undefined) {
    throw new CliUsageError(
      "usage: provisioning-daemon [--mode prod|dev] [--dry-run] <subcommand> [args]; default mode: prod; dev-only: poll-once, bootstrap-canvas <spec>, grant <courseId> <teacherEmail>",
    );
  }
  if (!isSubcommand(subcommand)) {
    throw new CliUsageError(`unknown subcommand: ${subcommand}`);
  }
  const definition = CLI_COMMANDS[subcommand];
  if (!(definition.modes as readonly CliMode[]).includes(mode)) {
    throw new CliUsageError(`${subcommand} is not available in ${mode} mode; use --mode dev`);
  }
  if (dryRun && !definition.dryRun) {
    throw new CliUsageError(`--dry-run is not supported for ${subcommand}`);
  }
  validateSubcommandArgs(subcommand, args, dryRun);
  return { mode, dryRun, subcommand, args };
}

/** Execute a validated invocation; the composition root supplies real or dry-run deps. */
export async function dispatchCli(invocation: CliInvocation, deps: CliDeps): Promise<number> {
  const runner: Record<CliSubcommand, (args: readonly string[]) => Promise<void>> = {
    watch: () => deps.watch(),
    "poll-once": () => deps.pollOnce(),
    "provision-pending": () => deps.provisionPending(),
    "roster-sweep": () => deps.rosterSweep(),
    "dlq-replay": () => deps.dlqReplay(),
    "retention-cleanup": (args) => deps.retentionCleanup(parseRetentionLoop(args)),
    "bootstrap-canvas": (args) => deps.bootstrapCanvas(args[0] ?? ""),
    grant: (args) => deps.grant(Number(args[0]), args[1]),
  };
  await runner[invocation.subcommand](invocation.args);
  return 0;
}

export async function runCli(argv: readonly string[], deps: CliDeps): Promise<number> {
  return dispatchCli(parseCliArgs(argv), deps);
}
