import { describe, expect, it } from "vitest";
import {
  WeKnoraApiError,
  WeKnoraClient,
  WorkspaceNotSelectedError,
} from "./index.js";

function json(data: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

function mockClient(responder: (request: Request) => Response | Promise<Response>) {
  const requests: Request[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    return responder(request);
  };
  return {
    requests,
    client: new WeKnoraClient({
      baseUrl: "https://weknora.test/",
      apiKey: "test-key",
      fetch,
    }),
  };
}

describe("OrganizationsApi", () => {
  describe("create", () => {
    it("creates an organization workspace", async () => {
      const org = { id: "org-1", name: "Team Alpha", owner_id: "u-1" };
      const { client, requests } = mockClient(() => json({ success: true, data: org }));

      const result = await client.organizations.create({
        name: "Team Alpha",
        description: "Engineering team",
      });

      expect(result).toMatchObject({ id: "org-1", name: "Team Alpha" });
      const req = requests[0]!;
      expect(req.method).toBe("POST");
      expect(req.url).toBe("https://weknora.test/api/v1/organizations");
      await expect(req.json()).resolves.toEqual({
        name: "Team Alpha",
        description: "Engineering team",
      });
    });

    it("sends optional invite and member-limit settings", async () => {
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { id: "org-cfg" } }),
      );

      await client.organizations.create({
        name: "cfg",
        invite_code_validity_days: 7,
        member_limit: 50,
        avatar: "https://example.com/icon.png",
      });

      await expect(requests[0]!.json()).resolves.toMatchObject({
        invite_code_validity_days: 7,
        member_limit: 50,
        avatar: "https://example.com/icon.png",
      });
    });

    it("throws on name conflict", async () => {
      const { client } = mockClient(() =>
        json({ success: false, error: "name taken" }, { status: 409 }),
      );

      const err = await client.organizations
        .create({ name: "dup" })
        .catch((caught: unknown) => caught);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err.status).toBe(409);
    });
  });

  describe("list", () => {
    it("fetches organizations joined by the current user", async () => {
      const orgs = [
        { id: "org-1", name: "Alpha" },
        { id: "org-2", name: "Beta" },
      ];
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { organizations: orgs } }),
      );

      const result = await client.organizations.list();

      expect(result).toEqual(orgs);
      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/organizations");
    });

    it("returns an empty list when no organizations exist", async () => {
      const { client } = mockClient(() =>
        json({ success: true, data: { organizations: [] } }),
      );

      const result = await client.organizations.list();

      expect(result).toEqual([]);
    });
  });

  describe("get", () => {
    it("gets organization details by ID", async () => {
      const org = { id: "org-1", name: "Alpha", my_role: "admin" };
      const { client, requests } = mockClient(() => json({ success: true, data: org }));

      const result = await client.organizations.get("org-1");

      expect(result).toEqual(org);
      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/organizations/org-1");
    });

    it("encodes organization ID with special characters", async () => {
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { id: "org/a" } }),
      );

      await client.organizations.get("org/a");

      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/organizations/org%2Fa");
    });

    it("throws on missing organization", async () => {
      const { client } = mockClient(() =>
        json({ success: false, error: "not found" }, { status: 404 }),
      );

      const err = await client.organizations.get("ghost").catch((caught: unknown) => caught);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err.status).toBe(404);
    });
  });

  describe("update", () => {
    it("updates organization settings", async () => {
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { id: "org-1", name: "updated" } }),
      );

      const result = await client.organizations.update("org-1", {
        name: "updated",
        description: "new desc",
        require_approval: true,
        searchable: false,
      });

      expect(result).toMatchObject({ id: "org-1", name: "updated" });
      const req = requests[0]!;
      expect(req.method).toBe("PUT");
      expect(req.url).toBe("https://weknora.test/api/v1/organizations/org-1");
      await expect(req.json()).resolves.toMatchObject({
        name: "updated",
        description: "new desc",
        require_approval: true,
        searchable: false,
      });
    });

    it("encodes the organization ID in the update URL", async () => {
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { id: "org/x" } }),
      );

      await client.organizations.update("org/x", { name: "x" });

      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/organizations/org%2Fx");
    });

    it("throws on update error", async () => {
      const { client } = mockClient(() =>
        json({ success: false, error: "forbidden" }, { status: 403 }),
      );

      const err = await client.organizations
        .update("org-1", { name: "nope" })
        .catch((caught: unknown) => caught);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err.status).toBe(403);
    });
  });

  describe("delete", () => {
    it("deletes an organization", async () => {
      const { client, requests } = mockClient(() => json({ success: true }));

      await expect(client.organizations.delete("org-del")).resolves.toBeUndefined();

      const req = requests[0]!;
      expect(req.method).toBe("DELETE");
      expect(req.url).toBe("https://weknora.test/api/v1/organizations/org-del");
    });

    it("encodes the organization ID in the delete URL", async () => {
      const { client, requests } = mockClient(() => json({ success: true }));

      await client.organizations.delete("org/id");

      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/organizations/org%2Fid");
    });

    it("throws on delete error", async () => {
      const { client } = mockClient(() =>
        json({ success: false, error: "not found" }, { status: 404 }),
      );

      const err = await client.organizations.delete("ghost").catch((caught: unknown) => caught);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err.status).toBe(404);
    });
  });

  describe("members", () => {
    it("lists organization members with roles", async () => {
      const members = [
        { id: "m-1", user_id: "u-1", username: "alice", role: "owner" },
        { id: "m-2", user_id: "u-2", username: "bob", role: "editor" },
      ];
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { members } }),
      );

      const result = await client.organizations.members("org-1");

      expect(result).toEqual(members);
      expect(requests[0]!.url).toBe(
        "https://weknora.test/api/v1/organizations/org-1/members",
      );
    });
  });

  describe("searchUsers", () => {
    it("searches users for invitation", async () => {
      const users = [{ id: "u-1", username: "charlie", email: "c@test.com", avatar: "" }];
      const { client, requests } = mockClient(() =>
        json({ success: true, data: users }),
      );

      const result = await client.organizations.searchUsers("org-1", "char");

      expect(result).toEqual(users);
      const url = new URL(requests[0]!.url);
      expect(url.pathname).toBe("/api/v1/organizations/org-1/search-users");
      expect(url.searchParams.get("q")).toBe("char");
      expect(url.searchParams.get("limit")).toBe("10");
    });

    it("honours the optional limit parameter", async () => {
      const { client, requests } = mockClient(() =>
        json({ success: true, data: [] }),
      );

      await client.organizations.searchUsers("org-1", "x", 5);

      expect(new URL(requests[0]!.url).searchParams.get("limit")).toBe("5");
    });
  });

  describe("invite", () => {
    it("invites a user to an organization", async () => {
      const { client, requests } = mockClient(() => json({ success: true }));

      await expect(
        client.organizations.invite("org-1", "u-99", "editor"),
      ).resolves.toBeUndefined();

      const req = requests[0]!;
      expect(req.method).toBe("POST");
      expect(req.url).toBe("https://weknora.test/api/v1/organizations/org-1/invite");
      await expect(req.json()).resolves.toEqual({ user_id: "u-99", role: "editor" });
    });

    it("throws on invite error", async () => {
      const { client } = mockClient(() =>
        json({ success: false, error: "user not found" }, { status: 404 }),
      );

      const err = await client.organizations
        .invite("org-1", "ghost", "viewer")
        .catch((caught: unknown) => caught);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err.status).toBe(404);
    });
  });

  describe("updateMemberRole", () => {
    it("updates a member's role", async () => {
      const { client, requests } = mockClient(() => json({ success: true }));

      await expect(
        client.organizations.updateMemberRole("org-1", "u-7", "admin"),
      ).resolves.toBeUndefined();

      const req = requests[0]!;
      expect(req.method).toBe("PUT");
      expect(req.url).toBe("https://weknora.test/api/v1/organizations/org-1/members/u-7");
      await expect(req.json()).resolves.toEqual({ role: "admin" });
    });

    it("encodes the user ID in the member URL", async () => {
      const { client, requests } = mockClient(() => json({ success: true }));

      await client.organizations.updateMemberRole("org/a", "user/id", "viewer");

      expect(requests[0]!.url).toBe(
        "https://weknora.test/api/v1/organizations/org%2Fa/members/user%2Fid",
      );
    });
  });

  describe("removeMember", () => {
    it("removes a member from an organization", async () => {
      const { client, requests } = mockClient(() => json({ success: true }));

      await expect(
        client.organizations.removeMember("org-1", "u-rm"),
      ).resolves.toBeUndefined();

      const req = requests[0]!;
      expect(req.method).toBe("DELETE");
      expect(req.url).toBe("https://weknora.test/api/v1/organizations/org-1/members/u-rm");
    });

    it("throws on removal error", async () => {
      const { client } = mockClient(() =>
        json({ success: false, error: "cannot remove owner" }, { status: 403 }),
      );

      const err = await client.organizations
        .removeMember("org-1", "owner-id")
        .catch((caught: unknown) => caught);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err.status).toBe(403);
    });
  });

  describe("knowledge base sharing", () => {
    it("shares a knowledge base to an organization", async () => {
      const share = { id: "s-1", knowledge_base_id: "kb-1", permission: "viewer" };
      const { client, requests } = mockClient(() => json({ success: true, data: share }));

      const result = await client.organizations.shareKnowledgeBase(
        "kb-1",
        "org-5",
        "viewer",
      );

      expect(result).toMatchObject({ id: "s-1", permission: "viewer" });
      const req = requests[0]!;
      expect(req.method).toBe("POST");
      expect(req.url).toBe("https://weknora.test/api/v1/knowledge-bases/kb-1/shares");
      await expect(req.json()).resolves.toEqual({
        organization_id: "org-5",
        permission: "viewer",
      });
    });

    it("lists shares for a knowledge base", async () => {
      const shares = [{ id: "s-1" }, { id: "s-2" }];
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { shares } }),
      );

      const result = await client.organizations.knowledgeBaseShares("kb-1");

      expect(result).toEqual(shares);
      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/knowledge-bases/kb-1/shares");
    });

    it("updates a knowledge base share permission", async () => {
      const { client, requests } = mockClient(() => json({ success: true }));

      await expect(
        client.organizations.updateKnowledgeBaseShare("kb-1", "s-1", "editor"),
      ).resolves.toBeUndefined();

      const req = requests[0]!;
      expect(req.method).toBe("PUT");
      expect(req.url).toBe(
        "https://weknora.test/api/v1/knowledge-bases/kb-1/shares/s-1",
      );
      await expect(req.json()).resolves.toEqual({ permission: "editor" });
    });

    it("removes a knowledge base share", async () => {
      const { client, requests } = mockClient(() => json({ success: true }));

      await expect(
        client.organizations.removeKnowledgeBaseShare("kb-1", "s-rm"),
      ).resolves.toBeUndefined();

      const req = requests[0]!;
      expect(req.method).toBe("DELETE");
      expect(req.url).toBe(
        "https://weknora.test/api/v1/knowledge-bases/kb-1/shares/s-rm",
      );
    });

    it("lists share records received by an organization", async () => {
      const shares = [{ id: "s-1", knowledge_base_id: "kb-1" }];
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { shares } }),
      );

      const result = await client.organizations.organizationKnowledgeBaseShares("org-1");

      expect(result).toEqual(shares);
      expect(requests[0]!.url).toBe(
        "https://weknora.test/api/v1/organizations/org-1/shares",
      );
    });

    it("lists shared knowledge bases for a specific org", async () => {
      const kbs = [
        { knowledge_base: { id: "kb-1", name: "docs" }, share_id: "s-1", permission: "viewer" },
      ];
      const { client, requests } = mockClient(() => json({ success: true, data: kbs }));

      const result = await client.organizations.sharedKnowledgeBases("org-1");

      expect(result).toEqual(kbs);
      expect(requests[0]!.url).toBe(
        "https://weknora.test/api/v1/organizations/org-1/shared-knowledge-bases",
      );
    });

    it("lists shared knowledge bases without an org ID (all shares)", async () => {
      const { client, requests } = mockClient(() =>
        json({ success: true, data: [] }),
      );

      await client.organizations.sharedKnowledgeBases();

      expect(requests[0]!.url).toBe(
        "https://weknora.test/api/v1/shared-knowledge-bases",
      );
    });

    it("throws on share error", async () => {
      const { client } = mockClient(() =>
        json({ success: false, error: "already shared" }, { status: 409 }),
      );

      const err = await client.organizations
        .shareKnowledgeBase("kb-1", "org-1", "viewer")
        .catch((caught: unknown) => caught);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err.status).toBe(409);
    });
  });

  describe("agent sharing", () => {
    it("shares an agent to an organization", async () => {
      const share = { id: "as-1", agent_id: "a-1", permission: "editor" };
      const { client, requests } = mockClient(() => json({ success: true, data: share }));

      const result = await client.organizations.shareAgent("a-1", "org-5", "editor");

      expect(result).toMatchObject({ id: "as-1", permission: "editor" });
      const req = requests[0]!;
      expect(req.method).toBe("POST");
      expect(req.url).toBe("https://weknora.test/api/v1/agents/a-1/shares");
      await expect(req.json()).resolves.toEqual({
        organization_id: "org-5",
        permission: "editor",
      });
    });

    it("lists shares for an agent", async () => {
      const shares = [{ id: "as-1" }];
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { shares } }),
      );

      const result = await client.organizations.agentShares("a-1");

      expect(result).toEqual(shares);
      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/agents/a-1/shares");
    });

    it("removes an agent share", async () => {
      const { client, requests } = mockClient(() => json({ success: true }));

      await expect(
        client.organizations.removeAgentShare("a-1", "as-rm"),
      ).resolves.toBeUndefined();

      const req = requests[0]!;
      expect(req.method).toBe("DELETE");
      expect(req.url).toBe("https://weknora.test/api/v1/agents/a-1/shares/as-rm");
    });

    it("lists agent share records received by an organization", async () => {
      const shares = [{ id: "as-1", agent_id: "a-1" }];
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { shares } }),
      );

      const result = await client.organizations.organizationAgentShares("org-1");

      expect(result).toEqual(shares);
      expect(requests[0]!.url).toBe(
        "https://weknora.test/api/v1/organizations/org-1/agent-shares",
      );
    });

    it("lists shared agents for a specific org", async () => {
      const agents = [
        { agent: { id: "a-1", name: "Helper" }, share_id: "as-1", permission: "viewer" },
      ];
      const { client, requests } = mockClient(() => json({ success: true, data: agents }));

      const result = await client.organizations.sharedAgents("org-1");

      expect(result).toEqual(agents);
      expect(requests[0]!.url).toBe(
        "https://weknora.test/api/v1/organizations/org-1/shared-agents",
      );
    });

    it("lists shared agents without an org ID (all shares)", async () => {
      const { client, requests } = mockClient(() =>
        json({ success: true, data: [] }),
      );

      await client.organizations.sharedAgents();

      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/shared-agents");
    });
  });
});

describe("WorkspacesApi", () => {
  it("gets the currently selected workspace", async () => {
    const org = { id: "org-1", name: "Selected WS", my_role: "editor" };
    const { client, requests } = mockClient(() => json({ success: true, data: org }));
    const workspace = client.withWorkspace("org-1");

    const result = await workspace.workspaces.selected();

    expect(result).toMatchObject({ id: "org-1", name: "Selected WS" });
    expect(requests[0]!.url).toBe("https://weknora.test/api/v1/organizations/org-1");
  });

  it("throws WorkspaceNotSelectedError when no workspace is selected", () => {
    const { client } = mockClient(() => json({ success: true, data: {} }));

    expect(() => client.workspaces.selected()).toThrow(WorkspaceNotSelectedError);
  });

  it("adds a knowledge base to the selected workspace", async () => {
    const share = { id: "s-1", knowledge_base_id: "kb-1" };
    const { client, requests } = mockClient(() => json({ success: true, data: share }));
    const workspace = client.withWorkspace("org/a");

    const result = await workspace.workspaces.addKnowledgeBase("kb-1", "editor");

    expect(result).toMatchObject({ id: "s-1" });
    await expect(requests[0]!.json()).resolves.toEqual({
      organization_id: "org/a",
      permission: "editor",
    });
  });

  it("updates knowledge base share permission in selected workspace", async () => {
    const { client, requests } = mockClient((req) => {
      if (req.method === "PUT") return json({ success: true });
      return json({ success: true, data: [] });
    });
    const workspace = client.withWorkspace("org-1");

    await expect(
      workspace.workspaces.updateKnowledgeBasePermission("kb-1", "s-1", "viewer"),
    ).resolves.toBeUndefined();

    expect(requests[0]!.url).toBe(
      "https://weknora.test/api/v1/knowledge-bases/kb-1/shares/s-1",
    );
    await expect(requests[0]!.json()).resolves.toEqual({ permission: "viewer" });
  });

  it("throws WorkspaceNotSelectedError when updating KB permission without workspace", () => {
    const { client } = mockClient(() => json({ success: true }));

    expect(() =>
      client.workspaces.updateKnowledgeBasePermission("kb-1", "s-1", "viewer"),
    ).toThrow(WorkspaceNotSelectedError);
  });

  it("removes a knowledge base share from the selected workspace", async () => {
    const { client, requests } = mockClient(() => json({ success: true }));
    const workspace = client.withWorkspace("org-1");

    await expect(
      workspace.workspaces.removeKnowledgeBase("kb-1", "s-rm"),
    ).resolves.toBeUndefined();

    expect(requests[0]!.method).toBe("DELETE");
    expect(requests[0]!.url).toBe(
      "https://weknora.test/api/v1/knowledge-bases/kb-1/shares/s-rm",
    );
  });

  it("throws WorkspaceNotSelectedError when removing KB without workspace", () => {
    const { client } = mockClient(() => json({ success: true }));

    expect(() =>
      client.workspaces.removeKnowledgeBase("kb-1", "s-1"),
    ).toThrow(WorkspaceNotSelectedError);
  });

  it("adds an agent to the selected workspace", async () => {
    const share = { id: "as-1", agent_id: "a-1" };
    const { client, requests } = mockClient(() => json({ success: true, data: share }));
    const workspace = client.withWorkspace("org-1");

    const result = await workspace.workspaces.addAgent("a-1", "editor");

    expect(result).toMatchObject({ id: "as-1" });
    expect(requests[0]!.method).toBe("POST");
    expect(requests[0]!.url).toBe("https://weknora.test/api/v1/agents/a-1/shares");
    await expect(requests[0]!.json()).resolves.toEqual({
      organization_id: "org-1",
      permission: "editor",
    });
  });

  it("lists agents visible in the selected workspace", async () => {
    const agents = [{ agent: { id: "a-1", name: "Helper" }, share_id: "as-1" }];
    const { client, requests } = mockClient(() => json({ success: true, data: agents }));
    const workspace = client.withWorkspace("org-1");

    const result = await workspace.workspaces.agents();

    expect(result).toEqual(agents);
    expect(requests[0]!.url).toBe(
      "https://weknora.test/api/v1/organizations/org-1/shared-agents",
    );
  });

  it("throws WorkspaceNotSelectedError when listing agents without workspace", () => {
    const { client } = mockClient(() => json({ success: true, data: [] }));

    expect(() => client.workspaces.agents()).toThrow(WorkspaceNotSelectedError);
  });

  it("removes an agent share from the selected workspace", async () => {
    const { client, requests } = mockClient(() => json({ success: true }));
    const workspace = client.withWorkspace("org-1");

    await expect(
      workspace.workspaces.removeAgent("a-1", "as-rm"),
    ).resolves.toBeUndefined();

    expect(requests[0]!.method).toBe("DELETE");
    expect(requests[0]!.url).toBe("https://weknora.test/api/v1/agents/a-1/shares/as-rm");
  });

  it("throws WorkspaceNotSelectedError when removing agent without workspace", () => {
    const { client } = mockClient(() => json({ success: true }));

    expect(() => client.workspaces.removeAgent("a-1", "as-1")).toThrow(
      WorkspaceNotSelectedError,
    );
  });

  it("workspaces and organizations are the same instance", () => {
    const { client } = mockClient(() => json({ success: true, data: [] }));

    expect(client.organizations).toBe(client.workspaces);
  });
});

describe("OrganizationsApi — edge cases", () => {
  it("handles a raw object response for create (no envelope)", async () => {
    const org = { id: "org-raw", name: "noenv" };
    const { client } = mockClient(() => json(org));

    const result = await client.organizations.create({ name: "noenv" });

    expect(result).toEqual(org);
  });

  it("handles a non-envelope object response for list", async () => {
    const orgs = [{ id: "o-1", name: "One" }];
    const { client } = mockClient(() => json({ organizations: orgs }));

    const result = await client.organizations.list();

    expect(result).toEqual(orgs);
  });
});
