import { rmSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  current: {
    tenant: {
      id: 10001,
      name: "Alpha",
      description: "First workspace",
      status: "active",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    },
  },
}));

vi.mock("../weknora/client", () => ({
  getWorkspaceService: vi.fn(async () => ({ authMe: async () => fixture.current })),
}));

import { closeDatabase, getDatabase } from "../db/client";
import { ensureLocalWorkspace } from "./persistence";

let path = "";
function useDatabase(): void {
  path = `/tmp/sjtu-persistence-${crypto.randomUUID()}.db`;
  process.env.DATABASE_PATH = path;
  getDatabase().sqlite.exec(
    "CREATE TABLE workspaces (id integer primary key, name text not null, description text not null default '', status text not null default 'active', created_at text not null, updated_at text not null); CREATE TABLE chat_sessions (id text primary key, workspace_id integer not null references workspaces(id), title text not null, workflow_id text not null, auto_title_pending integer not null default false, created_at text not null, updated_at text not null); CREATE TABLE workspace_cards (id text primary key, workspace_id integer not null references workspaces(id), content text not null, position integer not null, created_at text not null, updated_at text not null);",
  );
}
afterEach(() => {
  closeDatabase();
  if (path) rmSync(path, { force: true });
  path = "";
  fixture.current.tenant = {
    id: 10001,
    name: "Alpha",
    description: "First workspace",
    status: "active",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
});

describe("ensureLocalWorkspace", () => {
  it("upserts authenticated tenant metadata without deleting dependent records", async () => {
    useDatabase();
    await ensureLocalWorkspace(10001);
    const { sqlite } = getDatabase();
    sqlite.exec(
      "INSERT INTO chat_sessions VALUES ('s', 10001, 'Session', 'blank', 0, 'now', 'now'); INSERT INTO workspace_cards VALUES ('c', 10001, 'Card', 1, 'now', 'now');",
    );
    fixture.current.tenant = {
      ...fixture.current.tenant,
      name: "Renamed",
      updated_at: "2026-01-02T00:00:00Z",
    };
    await ensureLocalWorkspace(10001);
    expect(sqlite.prepare("SELECT name FROM workspaces WHERE id = 10001").get()).toEqual({
      name: "Renamed",
    });
    expect(sqlite.prepare("SELECT count(*) AS count FROM chat_sessions").get()).toEqual({
      count: 1,
    });
    expect(sqlite.prepare("SELECT count(*) AS count FROM workspace_cards").get()).toEqual({
      count: 1,
    });
  });

  it("rejects a mismatched scoped tenant without creating a row", async () => {
    useDatabase();
    fixture.current.tenant = { ...fixture.current.tenant, id: 10002 };
    await expect(ensureLocalWorkspace(10001)).rejects.toThrow("Workspace not found: 10001");
    expect(getDatabase().sqlite.prepare("SELECT count(*) AS count FROM workspaces").get()).toEqual({
      count: 0,
    });
  });
});
