import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every production module under `src/`, not just `src/server`: a grant write
 * hand-rolled in a route is the same defect. This scan is a backstop for the
 * compile-time boundary (`PortalGrantCommands`); it catches hand-written SQL
 * that the type system cannot see.
 */
const serverDir = join(import.meta.dirname, "../..");

function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      found.push(...sourceFiles(path));
      continue;
    }
    // The guard is about production writes; test doubles may mirror anything.
    if (entry.endsWith(".ts") && !entry.endsWith(".test.ts")) found.push(path);
  }
  return found;
}

/**
 * The portal raises named grant commands from `provisioning-core` and never
 * writes grant rows itself. Hand-rolled grant SQL is what let the reset paths
 * drift apart and left a purged grant stuck (#62): the field surgery has one
 * implementation, and this keeps a second one from creeping back in.
 */
describe("portal grant write boundary", () => {
  const files = sourceFiles(serverDir);

  it("scans a non-empty server tree", () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it("never writes grant rows outside provisioning-core", () => {
    const offenders = files.filter((file) => {
      const source = readFileSync(file, "utf8");
      return /\b(insert|update)\s*\(\s*grants\b/.test(source);
    });
    expect(offenders).toEqual([]);
  });
});
