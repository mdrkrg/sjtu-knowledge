import { readdir, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ADD_MEMBER_OPERATION,
  PipelineStep,
  PROVISION_COURSE_OPERATION,
  REMOVE_MEMBER_OPERATION,
  REPLAYABLE_OPERATIONS,
} from "../pipeline/steps.ts";
import { replayHandlers } from "./replay.ts";

/**
 * The enqueue ↔ replay contract: every dlq.enqueue call site must use an
 * operation with a replay handler. Course-management side effects are
 * converge-owned and keep their retry state on the entity, so the converge
 * loops must not enqueue at all.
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

function perFileCounts(sites: EnqueueSite[]): Record<string, number> {
  return sites.reduce<Record<string, number>>((counts, site) => {
    counts[site.file] = (counts[site.file] ?? 0) + 1;
    return counts;
  }, {});
}

describe("dlq enqueue ↔ replay invariant", () => {
  it("keeps every enqueue operation replayable", async () => {
    const sites = (await productionFiles()).flatMap(({ file, source }) =>
      extractEnqueueSites(file, source),
    );
    for (const site of sites) {
      for (const operation of resolveOperations(site)) {
        expect(
          REPLAYABLE_OPERATIONS.has(operation),
          `${site.file}:${site.line} enqueues "${operation}" with no replay handler`,
        ).toBe(true);
      }
    }
    // Anti-vacuous guards: the scan must actually see the known production
    // call sites, so a broken scan fails instead of passing silently.
    expect(sites.length).toBeGreaterThanOrEqual(4);
    const perFile = perFileCounts(sites);
    expect(perFile["roster/sweep.ts"]).toBeGreaterThanOrEqual(3);
    expect(perFile["pipeline/provision.ts"]).toBeGreaterThanOrEqual(1);
  });

  it("never enqueues from the course-management converge loops", async () => {
    const sites = (await productionFiles()).flatMap(({ file, source }) =>
      extractEnqueueSites(file, source),
    );
    expect(perFileCounts(sites)["course-management.ts"]).toBeUndefined();
  });

  it("gives every replayable operation a handler", () => {
    for (const operation of REPLAYABLE_OPERATIONS) {
      expect(replayHandlers[operation], `no handler for ${operation}`).toBeDefined();
    }
    for (const operation of Object.keys(replayHandlers)) {
      expect(
        REPLAYABLE_OPERATIONS.has(operation),
        `handler for ${operation} is not a replayable operation`,
      ).toBe(true);
    }
  });
});
