const SUBCOMMANDS = ["watch", "provision-pending", "roster-sweep", "dlq-replay"] as const;

export type CliSubcommand = (typeof SUBCOMMANDS)[number];

/** Runners for each subcommand; the composition root wires them to the daemon. */
export interface CliDeps {
  watch: () => Promise<void>;
  provisionPending: () => Promise<void>;
  rosterSweep: () => Promise<void>;
  dlqReplay: () => Promise<void>;
}

/** Thrown for a missing or unknown subcommand. */
export class CliUsageError extends Error {}

function isSubcommand(value: string): value is CliSubcommand {
  return (SUBCOMMANDS as readonly string[]).includes(value);
}

/**
 * Dispatch the first argument to its runner. Returns the process exit code
 * for a successful dispatch and rejects with CliUsageError otherwise.
 */
export async function runCli(argv: readonly string[], deps: CliDeps): Promise<number> {
  const [subcommand] = argv;
  if (subcommand === undefined) {
    throw new CliUsageError(
      "usage: provisioning-daemon <watch | provision-pending | roster-sweep | dlq-replay>",
    );
  }
  if (!isSubcommand(subcommand)) {
    throw new CliUsageError(`unknown subcommand: ${subcommand}`);
  }
  const runner: Record<CliSubcommand, () => Promise<void>> = {
    watch: deps.watch,
    "provision-pending": deps.provisionPending,
    "roster-sweep": deps.rosterSweep,
    "dlq-replay": deps.dlqReplay,
  };
  await runner[subcommand]();
  return 0;
}
