import { rmSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { closeDatabase, getDatabase } from "@/server/db/client";
import {
  DELETE as deleteShare,
  PUT as updateShare,
} from "./knowledge-bases/[knowledgeBaseId]/shares/[shareId]";
import {
  POST as createShare,
  GET as listShares,
} from "./knowledge-bases/[knowledgeBaseId]/shares/index";
import { POST as invite } from "./organizations/[organizationId]/invite";
import {
  DELETE as deleteMember,
  PUT as updateMember,
} from "./organizations/[organizationId]/members/[userId]";
import { GET as listMembers } from "./organizations/[organizationId]/members/index";
import { GET as searchUsers } from "./organizations/[organizationId]/search-users";
import {
  DELETE as deleteTenant,
  GET as getTenant,
  PUT as updateTenant,
} from "./tenants/[tenantId]";
import { POST as createTenant, GET as listTenants } from "./tenants/index";

let path = "";
const actorRequest = (url: string, init: RequestInit = {}, actor?: string): Request =>
  new Request(url, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(actor ? { "X-Mock-User-ID": actor } : {}),
      ...(init.headers ?? {}),
    },
  });

const useDatabase = (): void => {
  path = `/tmp/sjtu-tenant-route-${crypto.randomUUID()}.db`;
  process.env.DATABASE_PATH = path;
  const { sqlite } = getDatabase();
  sqlite.exec(`
    CREATE TABLE workspaces (id integer primary key, name text not null, description text, status text not null, created_at text not null, updated_at text not null);
    CREATE TABLE mock_users (id text primary key, username text not null unique, email text not null unique, avatar text, home_tenant_id integer not null);
    CREATE TABLE organizations (id text primary key, tenant_id integer not null unique references workspaces(id) on delete cascade, name text not null, description text, owner_id text not null references mock_users(id), created_at text not null, updated_at text not null);
    CREATE TABLE organization_members (id text primary key, organization_id text not null references organizations(id) on delete cascade, user_id text not null references mock_users(id), role text not null, joined_at text not null, unique(organization_id, user_id));
    CREATE TABLE workspace_knowledge_bases (id text primary key, tenant_id integer not null references workspaces(id) on delete cascade, name text not null, created_at text not null, updated_at text not null);
    CREATE TABLE knowledge_base_shares (id text primary key, knowledge_base_id text not null references workspace_knowledge_bases(id) on delete cascade, organization_id text not null references organizations(id) on delete cascade, permission text not null, created_at text not null, unique(knowledge_base_id, organization_id));
    CREATE TABLE chat_sessions (id text primary key, workspace_id integer not null references workspaces(id) on delete cascade, title text not null, workflow_id text not null, auto_title_pending integer not null default false, created_at text not null, updated_at text not null);
    CREATE TABLE chat_messages (id text primary key, session_id text not null references chat_sessions(id) on delete cascade, role text not null, parts_json text not null, references_json text not null, created_at text not null);
    CREATE TABLE workspace_cards (id text primary key, workspace_id integer not null references workspaces(id) on delete cascade, content text not null, position integer not null, created_at text not null, updated_at text not null);
  `);
};

afterEach(() => {
  closeDatabase();
  if (path) rmSync(path, { force: true });
});

describe("tenant mock routes", () => {
  it("returns WeKnora envelopes and creates the companion organization and default KB", async () => {
    useDatabase();
    const response = await createTenant({
      request: actorRequest("http://localhost/api/v1/tenants", {
        method: "POST",
        body: JSON.stringify({ name: "Research", description: "Notes" }),
      }),
    });
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body).toMatchObject({
      success: true,
      data: { id: expect.any(Number), name: "Research", description: "Notes", status: "active" },
    });
    expect(body.data.id).toBeGreaterThan(0);

    const { sqlite } = getDatabase();
    expect(
      sqlite
        .prepare("SELECT role FROM organization_members WHERE organization_id = ?")
        .get(`org-${body.data.id}`),
    ).toEqual({ role: "owner" });
    expect(
      sqlite
        .prepare("SELECT id FROM workspace_knowledge_bases WHERE tenant_id = ?")
        .get(body.data.id),
    ).toEqual({ id: `kb-${body.data.id}` });
    expect(
      await (
        await listTenants({ request: actorRequest("http://localhost/api/v1/tenants") })
      ).json(),
    ).toEqual({ success: true, data: { items: [body.data] } });
  });

  it("enforces partial updates, authority, and cascade deletion", async () => {
    useDatabase();
    const created = await createTenant({
      request: actorRequest("http://localhost/api/v1/tenants", {
        method: "POST",
        body: JSON.stringify({ name: "A", description: "first" }),
      }),
    });
    const tenant = (await created.json()).data;
    const second = await createTenant({
      request: actorRequest("http://localhost/api/v1/tenants", {
        method: "POST",
        body: JSON.stringify({ name: "B" }),
      }),
    });
    const secondTenant = (await second.json()).data;
    const updated = await updateTenant({
      params: { tenantId: String(tenant.id) },
      request: actorRequest("http://localhost", {
        method: "PUT",
        body: JSON.stringify({ name: "A2" }),
      }),
    });
    expect(await updated.json()).toMatchObject({
      success: true,
      data: { name: "A2", description: "first" },
    });
    expect(
      (
        await getTenant({
          params: { tenantId: String(tenant.id) },
          request: actorRequest("http://localhost", {}, "mock-user-alice"),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await deleteTenant({
          params: { tenantId: String(tenant.id) },
          request: actorRequest("http://localhost", {}, "mock-user-alice"),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await deleteTenant({
          params: { tenantId: String(tenant.id) },
          request: actorRequest("http://localhost"),
        })
      ).status,
    ).toBe(200);
    const { sqlite } = getDatabase();
    expect(
      sqlite
        .prepare("SELECT count(*) AS count FROM organizations WHERE tenant_id = ?")
        .get(tenant.id),
    ).toEqual({ count: 0 });
    expect(
      sqlite
        .prepare("SELECT count(*) AS count FROM workspace_knowledge_bases WHERE tenant_id = ?")
        .get(tenant.id),
    ).toEqual({ count: 0 });
    expect(
      (
        await deleteTenant({
          params: { tenantId: String(secondTenant.id) },
          request: actorRequest("http://localhost"),
        })
      ).status,
    ).toBe(409);
  });

  it("enforces organization and share permissions atomically", async () => {
    useDatabase();
    const created = await createTenant({
      request: actorRequest("http://localhost/api/v1/tenants", {
        method: "POST",
        body: JSON.stringify({ name: "Shared" }),
      }),
    });
    const tenant = (await created.json()).data;
    const organizationId = `org-${tenant.id}`;
    const knowledgeBaseId = `kb-${tenant.id}`;

    expect(
      (
        await searchUsers({
          params: { organizationId },
          request: actorRequest("http://localhost/api/v1/organizations/search-users?q=alice"),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await invite({
          params: { organizationId },
          request: actorRequest("http://localhost", {
            method: "POST",
            body: JSON.stringify({ user_id: "missing", role: "viewer" }),
          }),
        })
      ).status,
    ).toBe(404);
    const invited = await invite({
      params: { organizationId },
      request: actorRequest("http://localhost", {
        method: "POST",
        body: JSON.stringify({ user_id: "mock-user-alice", role: "viewer" }),
      }),
    });
    expect(invited.status).toBe(201);
    expect(await invited.json()).toEqual({
      success: true,
      message: "Member added successfully",
    });
    expect(
      (
        await invite({
          params: { organizationId },
          request: actorRequest("http://localhost", {
            method: "POST",
            body: JSON.stringify({ user_id: "mock-user-alice", role: "viewer" }),
          }),
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await updateTenant({
          params: { tenantId: String(tenant.id) },
          request: actorRequest(
            "http://localhost",
            { method: "PUT", body: JSON.stringify({ name: "Denied" }) },
            "mock-user-alice",
          ),
        })
      ).status,
    ).toBe(403);

    const members = await listMembers({
      params: { organizationId },
      request: actorRequest("http://localhost"),
    });
    expect(await members.json()).toMatchObject({
      success: true,
      data: {
        members: expect.arrayContaining([
          expect.objectContaining({ user_id: "mock-user-alice", role: "viewer" }),
        ]),
        total: 2,
      },
    });
    const { sqlite } = getDatabase();
    expect(
      sqlite
        .prepare("SELECT count(*) AS count FROM knowledge_base_shares WHERE knowledge_base_id = ?")
        .get(knowledgeBaseId),
    ).toEqual({ count: 0 });
    const createdShare = await createShare({
      params: { knowledgeBaseId },
      request: actorRequest("http://localhost", {
        method: "POST",
        body: JSON.stringify({ organization_id: organizationId, permission: "editor" }),
      }),
    });
    expect(createdShare.status).toBe(201);
    const share = (await createdShare.json()).data as { id: string; permission: string };
    expect(
      await (
        await listShares({
          params: { knowledgeBaseId },
          request: actorRequest("http://localhost"),
        })
      ).json(),
    ).toMatchObject({ success: true, data: { shares: [share], total: 1 } });
    expect(
      (
        await updateMember({
          params: { organizationId, userId: "mock-user-owner" },
          request: actorRequest("http://localhost", {
            method: "PUT",
            body: JSON.stringify({ role: "editor" }),
          }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await updateMember({
          params: { organizationId, userId: "mock-user-alice" },
          request: actorRequest("http://localhost", {
            method: "PUT",
            body: JSON.stringify({ role: "editor" }),
          }),
        })
      ).status,
    ).toBe(200);
    expect(
      sqlite
        .prepare("SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?")
        .get(organizationId, "mock-user-alice"),
    ).toEqual({ role: "editor" });
    expect(
      sqlite.prepare("SELECT permission FROM knowledge_base_shares WHERE id = ?").get(share.id),
    ).toEqual({ permission: "editor" });
    expect(
      (
        await updateShare({
          params: { knowledgeBaseId, shareId: share.id },
          request: actorRequest("http://localhost", {
            method: "PUT",
            body: JSON.stringify({ organization_id: organizationId, permission: "viewer" }),
          }),
        })
      ).status,
    ).toBe(200);
    expect(
      sqlite.prepare("SELECT permission FROM knowledge_base_shares WHERE id = ?").get(share.id),
    ).toEqual({ permission: "viewer" });
    expect(
      (
        await deleteShare({
          params: { knowledgeBaseId, shareId: share.id },
          request: actorRequest("http://localhost", {}, "mock-user-alice"),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await deleteMember({
          params: { organizationId, userId: "mock-user-owner" },
          request: actorRequest("http://localhost"),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await deleteMember({
          params: { organizationId, userId: "mock-user-alice" },
          request: actorRequest("http://localhost"),
        })
      ).status,
    ).toBe(200);
    expect(
      sqlite.prepare("SELECT permission FROM knowledge_base_shares WHERE id = ?").get(share.id),
    ).toEqual({ permission: "viewer" });
    expect(
      (
        await deleteShare({
          params: { knowledgeBaseId, shareId: share.id },
          request: actorRequest("http://localhost"),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await getTenant({
          params: { tenantId: String(tenant.id) },
          request: actorRequest("http://localhost", {}, "mock-user-alice"),
        })
      ).status,
    ).toBe(404);
  });
});
