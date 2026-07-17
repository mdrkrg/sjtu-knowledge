import { afterEach, describe, expect, it, vi } from "vitest";
import type { KnowledgeBaseShare, OrganizationMember, Tenant } from "@/shared/contracts";
import { createMockWorkspaceGateway } from "./tenantGateway";

const tenant: Tenant = {
  id: 10000,
  name: "SE2303-01 软件工程",
  description: "课程资料",
  status: "active",
  created_at: "now",
  updated_at: "now",
};
const alice: OrganizationMember = {
  id: "member-alice",
  user_id: "mock-user-alice",
  username: "alice",
  email: "alice@example.com",
  avatar: null,
  tenant_id: 20001,
  role: "viewer",
  joined_at: "now",
};
const share: KnowledgeBaseShare = {
  id: "share-1",
  knowledge_base_id: "kb-10000",
  organization_id: "org-10000",
  permission: "editor",
  created_at: "now",
};

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });

afterEach(() => vi.unstubAllGlobals());

describe("workspace tenant gateway", () => {
  it("maps official tenant and member envelopes for the active mock actor", async () => {
    const requests: Request[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(String(input), init);
        requests.push(request);
        if (request.url.endsWith("/api/v1/tenants"))
          return json({ success: true, data: { items: [tenant] } });
        if (request.url.endsWith("/api/v1/organizations/org-10000/members"))
          return json({ success: true, data: { members: [alice], total: 1 } });
        throw new Error(`Unexpected request: ${request.method} ${request.url}`);
      }),
    );

    await expect(createMockWorkspaceGateway("mock-user-alice").list()).resolves.toEqual([
      {
        ...tenant,
        id: "10000",
        organizationId: "org-10000",
        defaultKnowledgeBaseId: "kb-10000",
        myRole: "viewer",
      },
    ]);
    expect(requests).toHaveLength(2);
    expect(
      requests.every((request) => request.headers.get("X-Mock-User-ID") === "mock-user-alice"),
    ).toBe(true);
  });

  it("composes membership and organization-level KB sharing without per-user shares", async () => {
    const calls: Array<{ method: string; url: string; body: unknown }> = [];
    let shares: KnowledgeBaseShare[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(String(input), init);
        const body =
          request.method === "GET" || request.method === "DELETE"
            ? undefined
            : await request.json();
        calls.push({ method: request.method, url: request.url, body });
        if (request.url.endsWith("/invite"))
          return json({ success: true, message: "Member added successfully" });
        if (request.url.endsWith("/shares") && request.method === "GET")
          return json({ success: true, data: { shares, total: shares.length } });
        if (request.url.endsWith("/shares") && request.method === "POST") {
          shares = [share];
          return json({ success: true, data: share }, 201);
        }
        if (request.url.includes("/members/mock-user-alice") && request.method === "PUT")
          return json({ success: true });
        if (request.url.includes("/members/mock-user-alice") && request.method === "DELETE")
          return json({ success: true });
        throw new Error(`Unexpected request: ${request.method} ${request.url}`);
      }),
    );
    const gateway = createMockWorkspaceGateway();
    const workspace = {
      ...tenant,
      id: "10000",
      organizationId: "org-10000",
      defaultKnowledgeBaseId: "kb-10000",
      myRole: "owner" as const,
    };

    await gateway.grant(workspace, "mock-user-alice", "viewer");
    await gateway.updateAccess(workspace, "mock-user-alice", "editor");
    await gateway.remove(workspace, "mock-user-alice");

    expect(calls.map(({ method, url }) => `${method} ${new URL(url).pathname}`)).toEqual([
      "POST /api/v1/organizations/org-10000/invite",
      "GET /api/v1/knowledge-bases/kb-10000/shares",
      "POST /api/v1/knowledge-bases/kb-10000/shares",
      "PUT /api/v1/organizations/org-10000/members/mock-user-alice",
      "DELETE /api/v1/organizations/org-10000/members/mock-user-alice",
    ]);
    expect(calls[0].body).toEqual({ user_id: "mock-user-alice", role: "viewer" });
    expect(calls[2].body).toEqual({ organization_id: "org-10000", permission: "editor" });
    expect(calls[3].body).toEqual({ role: "editor" });
  });
});
