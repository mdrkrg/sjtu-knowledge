import { rmSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ member: true }));
vi.mock("@/server/weknora/client", () => ({
  getWorkspaceService: vi.fn(async (workspaceId: number) => {
    if (!fixture.member) throw new Error(`Workspace not found: ${workspaceId}`);
    return {
      authMe: async () => ({
        tenant: {
          id: workspaceId,
          name: "Alpha",
          description: "",
          status: "active",
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
      }),
    };
  }),
}));

import { closeDatabase, getDatabase } from "@/server/db/client";
import { GET, POST } from "./index";

let path = "";
function useDatabase(): void {
  path = `/tmp/sjtu-sessions-${crypto.randomUUID()}.db`;
  process.env.DATABASE_PATH = path;
  getDatabase().sqlite.exec(
    "CREATE TABLE chat_sessions (id text primary key, workspace_id integer not null, title text not null, workflow_id text not null, auto_title_pending integer not null default false, created_at text not null, updated_at text not null); CREATE INDEX ix_chat_sessions_workspace_updated ON chat_sessions(workspace_id, updated_at); CREATE TABLE chat_messages (id text primary key, session_id text not null references chat_sessions(id) on delete cascade, role text not null, parts_json text not null, references_json text not null, created_at text not null); CREATE INDEX ix_chat_messages_session_created ON chat_messages(session_id, created_at);",
  );
}
afterEach(() => {
  closeDatabase();
  if (path) rmSync(path, { force: true });
  path = "";
  fixture.member = true;
});

describe("session collection route", () => {
  it("authorizes SDK membership before listing and creating sessions", async () => {
    useDatabase();
    const list = await GET({
      request: new Request("http://localhost/api/sessions?workspace_id=10001"),
    });
    expect(list.status).toBe(200);
    await expect(list.json()).resolves.toEqual([]);
    const create = await POST({
      request: new Request("http://localhost/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspace_id: "10001", title: "First", workflow_id: "blank" }),
      }),
    });
    expect(create.status).toBe(201);
    await expect(create.json()).resolves.toMatchObject({ workspace_id: "10001" });
  });

  it("returns validation errors for invalid IDs and 404 for lost memberships", async () => {
    useDatabase();
    expect(
      (await GET({ request: new Request("http://localhost/api/sessions?workspace_id=0") })).status,
    ).toBe(400);
    fixture.member = false;
    expect(
      (await GET({ request: new Request("http://localhost/api/sessions?workspace_id=10001") }))
        .status,
    ).toBe(404);
    expect(
      getDatabase().sqlite.prepare("SELECT count(*) AS count FROM chat_sessions").get(),
    ).toEqual({
      count: 0,
    });
  });

  it.each([
    "01",
    " 1",
    "+1",
    "1.0",
    "1e3",
    "0",
    "9007199254740992",
  ])("rejects malformed query workspace ID %j before authorization", async (workspaceId) => {
    useDatabase();
    expect(
      (
        await GET({
          request: new Request(`http://localhost/api/sessions?workspace_id=${workspaceId}`),
        })
      ).status,
    ).toBe(400);
  });
  it.each([
    "01",
    " 1",
    "+1",
    "1.0",
    "1e3",
    "0",
    "9007199254740992",
  ])("rejects malformed create workspace ID %j", async (workspace_id) => {
    useDatabase();
    const response = await POST({
      request: new Request("http://localhost/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspace_id }),
      }),
    });
    expect(response.status).toBe(400);
  });
});
