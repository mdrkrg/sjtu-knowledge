import { readdir, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ADD_MEMBER_OPERATION,
  DELETE_WORKSPACE_OPERATION,
  PipelineStep,
  PROVISION_COURSE_OPERATION,
  PROVISION_OPERATIONS,
  REMOVE_MEMBER_OPERATION,
  REMOVE_TEACHER_MEMBER_OPERATION,
  REPLAYABLE_OPERATIONS,
  STATE_DRIVEN_OPERATIONS,
} from "../pipeline/steps.ts";
import { makeActiveGrant, makeDeps, makeDlqEntry } from "../test/fakes.ts";
import { runDlqReplay } from "./replay.ts";

/**
 * The enqueue ↔ replay contract: every dlq.enqueue call site must use an
 * operation that either has a replay handler or is on the explicit
 * "state-driven, not replayed" whitelist. Orphan operations — enqueued
 * strings no handler knows — are the root cause of the pause_datasource /
 * remove_teacher_member regressions, where entries parked immediately as
 * "unreplayable" and polluted the read-only diagnostics.
 */

const DAEMON_SRC = resolve(import.meta.dirname, "..");

interface EnqueueSite {
  /** Path relative to the daemon src root. */
  file: string;
  line: number;
  /** The raw operation expression text, or "<shorthand>" for `operation,`. */
  expression: string;
}

async function productionFiles(): Promise<Array<{ file: string; source: string }>> {
  const paths = await readdir(DAEMON_SRC, { recursive: true });
  const files: Array<{ file: string; source: string }> = [];
  for (const path of paths) {
    if (!path.endsWith(".ts") || path.endsWith(".test.ts") || path.startsWith("test/")) continue;
    if (!(await stat(join(DAEMON_SRC, path))).isFile()) continue;
    files.push({ file: path, source: await readFile(join(DAEMON_SRC, path), "utf8") });
  }
  return files;
}

function extractEnqueueSites(file: string, source: string): EnqueueSite[] {
  const sites: EnqueueSite[] = [];
  for (const call of source.matchAll(/dlq\.enqueue\(\s*\{/g)) {
    // The operation property is always within the first lines of the entry
    // literal; a bounded window keeps the extraction independent of what
    // follows the call.
    const window = source.slice(call.index, call.index + 500);
    const colon = /(?<![\w:])operation:\s*([^,\n}]+)/.exec(window);
    const shorthand = /(?<![\w:])operation\s*,/.exec(window);
    const match = colon ?? shorthand;
    if (match === null) {
      throw new Error(
        `enqueue at ${file} has no operation property; extend dlq-operations.test.ts`,
      );
    }
    sites.push({
      file,
      line: source.slice(0, call.index + match.index).split("\n").length,
      expression: colon === null ? "<shorthand>" : match[1].trim(),
    });
  }
  return sites;
}

/** Named operation constants an enqueue may reference, with their values. */
const OPERATION_CONSTANTS: Record<string, string> = {
  ADD_MEMBER_OPERATION,
  REMOVE_MEMBER_OPERATION,
  DELETE_WORKSPACE_OPERATION,
  REMOVE_TEACHER_MEMBER_OPERATION,
  PROVISION_COURSE_OPERATION,
};

function resolveOperations(site: EnqueueSite): Set<string> {
  const literal = /^["'](.+)["']$/.exec(site.expression);
  if (literal !== null) return new Set([literal[1]]);
  const step = /^PipelineStep\.(\w+)$/.exec(site.expression);
  if (step !== null) return new Set([PipelineStep[step[1] as keyof typeof PipelineStep]]);
  if (site.expression in OPERATION_CONSTANTS) {
    return new Set([OPERATION_CONSTANTS[site.expression]]);
  }
  if (site.expression === "<shorthand>") {
    // Only the provisioning failure recorder passes a dynamic operation
    // (the failed step or the fallback); both replay the pipeline.
    if (site.file !== "pipeline/provision.ts") {
      throw new Error(
        `dynamic enqueue operation at ${site.file}:${site.line}; extend dlq-operations.test.ts`,
      );
    }
    return new Set([...Object.values(PipelineStep), PROVISION_COURSE_OPERATION]);
  }
  throw new Error(
    `unrecognized operation expression "${site.expression}" at ${site.file}:${site.line}; extend dlq-operations.test.ts`,
  );
}

describe("dlq enqueue ↔ replay invariant", () => {
  it("keeps every enqueue operation replayable or explicitly state-driven", async () => {
    const sites = (await productionFiles()).flatMap(({ file, source }) =>
      extractEnqueueSites(file, source),
    );
    const allowed = new Set([...REPLAYABLE_OPERATIONS, ...STATE_DRIVEN_OPERATIONS]);
    for (const site of sites) {
      for (const operation of resolveOperations(site)) {
        expect(
          allowed.has(operation),
          `${site.file}:${site.line} enqueues "${operation}" with no replay handler and no state-driven whitelist entry`,
        ).toBe(true);
      }
    }
    // Anti-vacuous guards: the scan must actually see the known production
    // call sites, so a broken scan fails instead of passing silently.
    expect(sites.length).toBeGreaterThanOrEqual(7);
    const perFile = sites.reduce<Record<string, number>>((counts, site) => {
      counts[site.file] = (counts[site.file] ?? 0) + 1;
      return counts;
    }, {});
    expect(perFile["course-management.ts"]).toBeGreaterThanOrEqual(3);
    expect(perFile["roster/sweep.ts"]).toBeGreaterThanOrEqual(3);
    expect(perFile["pipeline/provision.ts"]).toBeGreaterThanOrEqual(1);
  });

  it("keeps the replayable and state-driven registries disjoint and complete", () => {
    for (const operation of STATE_DRIVEN_OPERATIONS) {
      expect(REPLAYABLE_OPERATIONS.has(operation)).toBe(false);
    }
    for (const operation of PROVISION_OPERATIONS) {
      expect(REPLAYABLE_OPERATIONS.has(operation)).toBe(true);
    }
  });

  it("parks every state-driven operation as unreplayable", async () => {
    expect(STATE_DRIVEN_OPERATIONS.size).toBeGreaterThan(0);
    for (const operation of STATE_DRIVEN_OPERATIONS) {
      const deps = makeDeps();
      deps.grants.grants = [makeActiveGrant()];
      deps.dlq.entries = [makeDlqEntry({ operation, payload: {}, nextRetryAt: new Date() })];

      await runDlqReplay(deps, { baseBackoffMs: 60_000, maxRetries: 3 });

      // No handler may ever grow for these silently: the entry must park
      // with the unreplayable marker, not loop through backoff.
      expect(deps.dlq.entries).toHaveLength(1);
      expect(deps.dlq.entries[0].error).toContain("unreplayable");
      expect(deps.dlq.entries[0].error).toContain(operation);
    }
  });
});
