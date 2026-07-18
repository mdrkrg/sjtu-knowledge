import { describe, expect, it } from "vitest";
import { WeKnoraApiError, WeKnoraClient } from "./index.js";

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
