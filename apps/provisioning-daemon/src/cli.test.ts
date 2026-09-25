import { describe, expect, it, type Mock, vi } from "vitest";
import { type CliDeps, CliUsageError, runCli } from "./cli.ts";

function makeCliDeps(overrides: Partial<CliDeps> = {}): CliDeps {
  return {
    watch: vi.fn(async () => {}),
    provisionPending: vi.fn(async () => {}),
    rosterSweep: vi.fn(async () => {}),
    dlqReplay: vi.fn(async () => {}),
    retentionCleanup: vi.fn(async () => {}),
    bootstrapCanvas: vi.fn(async () => {}),
    grant: vi.fn(async () => {}),
    ...overrides,
  };
}

describe("runCli", () => {
  it.each([
    ["watch", "watch"],
    ["provision-pending", "provisionPending"],
    ["roster-sweep", "rosterSweep"],
    ["dlq-replay", "dlqReplay"],
    ["retention-cleanup", "retentionCleanup"],
    ["bootstrap-canvas", "bootstrapCanvas"],
    ["grant", "grant"],
  ] as const)("dispatches %s to its runner", async (command, runner) => {
    const deps = makeCliDeps();
    const exitCode = await runCli([command], deps);
    expect(exitCode).toBe(0);
    expect(deps[runner] as Mock).toHaveBeenCalledOnce();
  });

  it("passes the spec path to the bootstrap runner", async () => {
    const deps = makeCliDeps();
    await runCli(["bootstrap-canvas", "spec.json"], deps);
    expect(deps.bootstrapCanvas).toHaveBeenCalledWith("spec.json");
  });

  it("parses the course id and teacher email for the grant runner", async () => {
    const deps = makeCliDeps();
    await runCli(["grant", "101", "teacher@sjtu.edu.cn"], deps);
    expect(deps.grant).toHaveBeenCalledWith(101, "teacher@sjtu.edu.cn");
  });

  it("runs one retention pass when no flag is given", async () => {
    const deps = makeCliDeps();
    await runCli(["retention-cleanup"], deps);
    expect(deps.retentionCleanup).toHaveBeenCalledWith(false);
  });

  it("passes --loop to the retention runner", async () => {
    const deps = makeCliDeps();
    await runCli(["retention-cleanup", "--loop"], deps);
    expect(deps.retentionCleanup).toHaveBeenCalledWith(true);
  });

  it("rejects unknown retention-cleanup arguments", async () => {
    const deps = makeCliDeps();
    await expect(runCli(["retention-cleanup", "--fast"], deps)).rejects.toThrow(CliUsageError);
    expect(deps.retentionCleanup).not.toHaveBeenCalled();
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
