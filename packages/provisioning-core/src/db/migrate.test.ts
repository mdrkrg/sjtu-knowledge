import { describe, expect, it } from "vitest";
import { planPendingMigrations, requireDatabaseUrl } from "./migrate.js";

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

describe("requireDatabaseUrl", () => {
  it("rejects a missing value", () => {
    expect(() => requireDatabaseUrl(undefined)).toThrow("DATABASE_URL is required");
    expect(() => requireDatabaseUrl("")).toThrow("DATABASE_URL is required");
  });

  it("rejects an unparseable value and echoes the raw input", () => {
    expect(() => requireDatabaseUrl('"postgres://user:pass@host/db"')).toThrow(
      'DATABASE_URL is not a valid URL: "postgres://user:pass@host/db"',
    );
  });

  it("passes through a parseable value", () => {
    const url = "postgres://user:pass@localhost:5432/provisioning";
    expect(requireDatabaseUrl(url)).toBe(url);
  });
});
