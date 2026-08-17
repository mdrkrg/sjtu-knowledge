import { describe, expect, it, vi } from "vitest";
import { type CliDeps, CliUsageError, runCli } from "./cli.ts";

function makeCliDeps(overrides: Partial<CliDeps> = {}): CliDeps {
  return {
    watch: vi.fn(async () => {}),
    provisionPending: vi.fn(async () => {}),
    rosterSweep: vi.fn(async () => {}),
    dlqReplay: vi.fn(async () => {}),
    ...overrides,
  };
}

describe("runCli", () => {
  it("dispatches watch to the watch runner", async () => {
    const deps = makeCliDeps();
    const exitCode = await runCli(["watch"], deps);
    expect(exitCode).toBe(0);
    expect(deps.watch).toHaveBeenCalledOnce();
  });

  it("dispatches provision-pending to the pipeline runner", async () => {
    const deps = makeCliDeps();
    await runCli(["provision-pending"], deps);
    expect(deps.provisionPending).toHaveBeenCalledOnce();
  });

  it("dispatches roster-sweep to the sweep runner", async () => {
    const deps = makeCliDeps();
    await runCli(["roster-sweep"], deps);
    expect(deps.rosterSweep).toHaveBeenCalledOnce();
  });

  it("dispatches dlq-replay to the replay runner", async () => {
    const deps = makeCliDeps();
    await runCli(["dlq-replay"], deps);
    expect(deps.dlqReplay).toHaveBeenCalledOnce();
  });

  it("rejects with usage instructions when no subcommand is given", async () => {
    const deps = makeCliDeps();
    await expect(runCli([], deps)).rejects.toThrow(CliUsageError);
  });

  it("rejects with an unknown subcommand error for anything else", async () => {
    const deps = makeCliDeps();
    await expect(runCli(["unknown"], deps)).rejects.toThrow(/unknown subcommand/);
    expect(deps.watch).not.toHaveBeenCalled();
  });
});
