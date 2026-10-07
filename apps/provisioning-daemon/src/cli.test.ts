import { describe, expect, it, type Mock, vi } from "vitest";
import { CLI_COMMANDS, type CliDeps, CliUsageError, parseCliArgs, runCli } from "./cli.ts";

function makeCliDeps(overrides: Partial<CliDeps> = {}): CliDeps {
  return {
    watch: vi.fn(async () => {}),
    pollOnce: vi.fn(async () => {}),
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
  ] as const)("dispatches %s to its runner", async (command, runner) => {
    const deps = makeCliDeps();
    const exitCode = await runCli([command], deps);
    expect(exitCode).toBe(0);
    expect(deps[runner] as Mock).toHaveBeenCalledOnce();
  });

  it.each([
    ["poll-once", [], "pollOnce"],
    ["bootstrap-canvas", ["spec.json"], "bootstrapCanvas"],
    ["grant", ["101", "teacher@sjtu.edu.cn"], "grant"],
  ] as const)("dispatches dev-only %s with an explicit mode", async (command, args, runner) => {
    const deps = makeCliDeps();
    expect(await runCli(["--mode", "dev", command, ...args], deps)).toBe(0);
    expect(deps[runner] as Mock).toHaveBeenCalledOnce();
  });

  it("passes the spec path to the bootstrap runner", async () => {
    const deps = makeCliDeps();
    await runCli(["--mode", "dev", "bootstrap-canvas", "spec.json"], deps);
    expect(deps.bootstrapCanvas).toHaveBeenCalledWith("spec.json");
  });

  it("parses the course id and teacher email for the grant runner", async () => {
    const deps = makeCliDeps();
    await runCli(["--mode", "dev", "grant", "101", "teacher@sjtu.edu.cn"], deps);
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

describe("parseCliArgs", () => {
  it.each([
    "watch",
    "provision-pending",
    "roster-sweep",
    "dlq-replay",
    "retention-cleanup",
  ])("%s is available by default and in both explicit modes", (command) => {
    expect(parseCliArgs([command])).toMatchObject({ mode: "prod", dryRun: false });
    for (const mode of ["prod", "dev"]) {
      expect(parseCliArgs(["--mode", mode, command])).toMatchObject({ mode });
    }
  });

  it.each(["poll-once", "bootstrap-canvas", "grant"])("%s requires dev mode", (command) => {
    expect(() => parseCliArgs([command])).toThrow(/prod mode.*--mode dev/u);
    expect(() => parseCliArgs(["--mode", "prod", command])).toThrow(/prod mode.*--mode dev/u);
  });

  it("does not infer dev mode from NODE_ENV", () => {
    vi.stubEnv("NODE_ENV", "development");
    try {
      expect(() => parseCliArgs(["poll-once"])).toThrow("prod mode");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("allows dry-run global options in either order", () => {
    for (const prefix of [
      ["--mode", "dev", "--dry-run"],
      ["--dry-run", "--mode", "dev"],
    ]) {
      expect(parseCliArgs([...prefix, "poll-once"])).toEqual({
        mode: "dev",
        dryRun: true,
        subcommand: "poll-once",
        args: [],
      });
    }
    expect(parseCliArgs(["--dry-run", "provision-pending"]).dryRun).toBe(true);
    expect(parseCliArgs(["--mode", "prod", "--dry-run", "retention-cleanup"]).dryRun).toBe(true);
  });

  it("applies the registry's dry-run policy to every command", () => {
    for (const [command, definition] of Object.entries(CLI_COMMANDS)) {
      const args =
        command === "grant"
          ? ["101", "teacher@sjtu.edu.cn"]
          : command === "bootstrap-canvas"
            ? ["spec.json"]
            : [];
      const argv = ["--mode", "dev", "--dry-run", command, ...args];
      if (definition.dryRun) expect(parseCliArgs(argv).dryRun).toBe(true);
      else expect(() => parseCliArgs(argv)).toThrow("--dry-run is not supported");
    }
  });

  it.each([
    [],
    ["--mode"],
    ["--mode", "sandbox", "watch"],
    ["--mode", "dev", "--mode", "prod", "watch"],
    ["--dry-run", "--dry-run", "roster-sweep"],
    ["--unknown", "watch"],
    ["constructor"],
    ["watch", "--mode", "dev"],
    ["--dry-run", "watch"],
    ["--dry-run", "retention-cleanup", "--loop"],
    ["--mode", "dev", "bootstrap-canvas"],
    ["--mode", "dev", "grant"],
    ["--mode", "dev", "grant", "0", "teacher@sjtu.edu.cn"],
  ])("rejects malformed argv %j", (...argv) => {
    expect(() => parseCliArgs(argv)).toThrow(CliUsageError);
  });
});
