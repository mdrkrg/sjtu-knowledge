import { describe, expect, it } from "vitest";
import { planPendingMigrations } from "./migrate.js";

describe("planPendingMigrations", () => {
  it("returns every sql file in lexical order when none are applied", () => {
    expect(planPendingMigrations(["0002_b.sql", "0001_a.sql"], new Set())).toEqual([
      "0001_a.sql",
      "0002_b.sql",
    ]);
  });

  it("skips files that are already applied", () => {
    expect(planPendingMigrations(["0000_a.sql", "0001_b.sql"], new Set(["0000_a.sql"]))).toEqual([
      "0001_b.sql",
    ]);
  });
});
