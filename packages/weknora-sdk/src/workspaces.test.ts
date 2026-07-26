import { describe, expect, expectTypeOf, it } from "vitest";
import {
  WeKnoraApiError,
  WeKnoraClient,
  type WorkspaceMembership,
  WorkspaceNotSelectedError,
  type WorkspaceRole,
  WorkspacesApi,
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
      token: "access-1",
      fetch,
    }),
  };
}

function apiError(
  status: number,
  code: string | number,
  message: string,
  details?: unknown,
): Response {
  return json(
    {
      success: false,
      error: { code, message, details },
    },
    { status },
  );
}

async function caughtApiError(operation: Promise<unknown>): Promise<WeKnoraApiError> {
  return operation.then(
    () => {
      throw new Error("Expected the operation to reject");
    },
    (caught: unknown) => caught as WeKnoraApiError,
  );
}

const WORKSPACE = {
  id: 42,
  name: "SE2303",
  description: "Summer project",
  status: "active",
  business: "education",
  storage_quota: 10_737_418_240,
  storage_used: 1024,
  retriever_engines: { engines: [] },
  created_at: "2026-07-24T09:00:00Z",
  updated_at: "2026-07-24T09:00:00Z",
};

const MEMBER = {
  user_id: "user/2",
  email: "student@example.com",
  username: "student",
  avatar: "",
  role: "contributor",
  status: "active",
  invited_by: "owner-1",
  joined_at: "2026-07-24T10:00:00Z",
};

const INVITATION = {
  id: 9,
  tenant_id: 42,
  invitee_user_id: "user-2",
  invitee_email: "student@example.com",
  invitee_name: "student",
  invited_by: "owner-1",
  role: "contributor",
  status: "pending",
  message: "Welcome",
  expires_at: "2026-07-31T10:00:00Z",
  created_at: "2026-07-24T10:00:00Z",
};

describe("WorkspacesApi scope and public surface", () => {
  it("S-01 exposes client.workspaces and the Workspace role types", () => {
    const { client } = mockClient(() => json({ success: true, data: {} }));

    expect(client.workspaces).toBeInstanceOf(WorkspacesApi);
    expectTypeOf<WorkspaceMembership["role"]>().toEqualTypeOf<WorkspaceRole>();
    expectTypeOf<Extract<WorkspaceRole, "editor">>().toEqualTypeOf<never>();
  });

  it("S-02 rejects scoped lifecycle methods before sending a request", async () => {
    const { client, requests } = mockClient(() => json({ success: true, data: WORKSPACE }));

    await expect(client.workspaces.get()).rejects.toBeInstanceOf(WorkspaceNotSelectedError);
    await expect(client.workspaces.update({ name: "renamed" })).rejects.toBeInstanceOf(
      WorkspaceNotSelectedError,
    );
    await expect(client.workspaces.delete()).rejects.toBeInstanceOf(WorkspaceNotSelectedError);
    expect(requests).toHaveLength(0);
  });

  it("S-03 rejects scoped member and invitation methods before sending a request", async () => {
    const { client, requests } = mockClient(() => json({ success: true }));

    await expect(client.workspaces.listMembers()).rejects.toBeInstanceOf(WorkspaceNotSelectedError);
    await expect(
      client.workspaces.inviteMember({
        email: "student@example.com",
        role: "viewer",
      }),
    ).rejects.toBeInstanceOf(WorkspaceNotSelectedError);
    await expect(client.workspaces.leave()).rejects.toBeInstanceOf(WorkspaceNotSelectedError);
    expect(requests).toHaveLength(0);
  });

  it("S-04 derives both the tenant path and header from one immutable scope", async () => {
    const { client, requests } = mockClient(() => json({ success: true, data: WORKSPACE }));

    await client.withWorkspace(42).workspaces.get();

    expect(requests[0]?.url).toBe("https://weknora.test/api/v1/tenants/42");
    expect(requests[0]?.headers.get("X-Tenant-ID")).toBe("42");
  });

  it("S-05 keeps concurrent scoped clients isolated", async () => {
    const { client, requests } = mockClient((request) => {
      const id = Number(request.headers.get("X-Tenant-ID"));
      return json({ success: true, data: { ...WORKSPACE, id } });
    });

    const [left, right] = await Promise.all([
      client.withWorkspace(41).workspaces.get(),
      client.withWorkspace(42).workspaces.get(),
    ]);

    expect([left.id, right.id]).toEqual([41, 42]);
    expect(
      requests.map((request) => [
        new URL(request.url).pathname,
        request.headers.get("X-Tenant-ID"),
      ]),
    ).toEqual([
      ["/api/v1/tenants/41", "41"],
      ["/api/v1/tenants/42", "42"],
    ]);
  });

  it("S-06 forwards RequestOptions signal and headers", async () => {
    const controller = new AbortController();
    const { client, requests } = mockClient(() => json({ success: true, data: WORKSPACE }));

    await client.withWorkspace(42).workspaces.get({
      signal: controller.signal,
      headers: { "X-Trace-ID": "trace-1" },
    });

    expect(requests[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(requests[0]?.signal.aborted).toBe(false);
    expect(requests[0]?.headers.get("X-Trace-ID")).toBe("trace-1");
  });
});

describe("WorkspacesApi lifecycle", () => {
  it("L-01 lists Workspace items and preserves an empty list", async () => {
    let call = 0;
    const { client, requests } = mockClient(() => {
      call += 1;
      return json({ success: true, data: { items: call === 1 ? [WORKSPACE] : [] } });
    });

    await expect(client.workspaces.list()).resolves.toEqual([WORKSPACE]);
    await expect(client.workspaces.list()).resolves.toEqual([]);
    expect(requests.map((request) => request.url)).toEqual([
      "https://weknora.test/api/v1/tenants",
      "https://weknora.test/api/v1/tenants",
    ]);
  });

  it("L-02 creates a Workspace with only the self-service fields", async () => {
    const created = { ...WORKSPACE, api_key: "one-time-secret" };
    const { client, requests } = mockClient(() =>
      json({ success: true, data: created }, { status: 201 }),
    );

    const result = await client.workspaces.create({
      name: "SE2303",
      description: "Summer project",
    });

    expect(result).toEqual(created);
    expect(requests[0]?.method).toBe("POST");
    expect(requests[0]?.url).toBe("https://weknora.test/api/v1/tenants");
    await expect(requests[0]?.json()).resolves.toEqual({
      name: "SE2303",
      description: "Summer project",
    });
  });

  it("L-03 preserves the typed self-service-disabled error", async () => {
    const { client } = mockClient(() =>
      apiError(403, 2005, "Tenant self-service creation is disabled", { policy: "invite_only" }),
    );

    const error = await caughtApiError(client.workspaces.create({ name: "blocked" }));

    expect(error).toBeInstanceOf(WeKnoraApiError);
    expect(error).toMatchObject({
      status: 403,
      code: 2005,
      details: { policy: "invite_only" },
    });
  });

  it("L-04 does not retry a Workspace create rejected by the quota", async () => {
    let calls = 0;
    const { client } = mockClient(() => {
      calls += 1;
      return apiError(429, "quota_reached", "Workspace quota reached");
    });

    const error = await caughtApiError(client.workspaces.create({ name: "too-many" }));

    expect(error).toMatchObject({ status: 429, code: "quota_reached" });
    expect(calls).toBe(1);
  });

  it("L-05 gets the selected Workspace", async () => {
    const { client } = mockClient(() => json({ success: true, data: WORKSPACE }));

    await expect(client.withWorkspace(42).workspaces.get()).resolves.toEqual(WORKSPACE);
  });

  it("L-06 sends only explicitly supplied update fields", async () => {
    const { client, requests } = mockClient(() =>
      json({ success: true, data: { ...WORKSPACE, name: "Renamed" } }),
    );

    const result = await client.withWorkspace(42).workspaces.update({ name: "Renamed" });

    expect(result.name).toBe("Renamed");
    expect(requests[0]?.method).toBe("PUT");
    await expect(requests[0]?.json()).resolves.toEqual({ name: "Renamed" });
  });

  it("L-07 preserves an explicit empty description", async () => {
    const { client, requests } = mockClient(() =>
      json({ success: true, data: { ...WORKSPACE, description: "" } }),
    );

    await client.withWorkspace(42).workspaces.update({ description: "" });

    await expect(requests[0]?.json()).resolves.toEqual({ description: "" });
  });

  it("L-08 deletes the selected Workspace and resolves void", async () => {
    const { client, requests } = mockClient(() => json({ success: true }));

    await expect(client.withWorkspace(42).workspaces.delete()).resolves.toBeUndefined();

    expect(requests[0]?.method).toBe("DELETE");
    expect(requests[0]?.url).toBe("https://weknora.test/api/v1/tenants/42");
  });

  it("L-09 preserves lifecycle error status, code, and details", async () => {
    const { client } = mockClient(() =>
      apiError(403, "owner_required", "Owner role required", { minimum_role: "owner" }),
    );

    const error = await caughtApiError(client.withWorkspace(42).workspaces.delete());

    expect(error).toMatchObject({
      status: 403,
      code: "owner_required",
      details: { minimum_role: "owner" },
    });
  });

  it("L-10 never switches or refreshes identity after create and delete", async () => {
    const { client, requests } = mockClient((request) => {
      if (request.method === "POST")
        return json({ success: true, data: WORKSPACE }, { status: 201 });
      return json({ success: true });
    });

    await client.workspaces.create({ name: "SE2303" });
    await client.withWorkspace(42).workspaces.delete();

    expect(requests).toHaveLength(2);
    expect(requests.every((request) => !request.url.includes("/auth/"))).toBe(true);
  });
});

describe("WorkspacesApi members", () => {
  it("M-01 lists a filtered member page with pagination metadata", async () => {
    const { client, requests } = mockClient(() =>
      json({
        success: true,
        data: { members: [MEMBER], total: 21, page: 2, page_size: 10 },
      }),
    );

    const result = await client.withWorkspace(42).workspaces.listMembers({
      q: "student name",
      page: 2,
      page_size: 10,
    });

    expect(result).toEqual({ members: [MEMBER], total: 21, page: 2, page_size: 10 });
    const url = new URL(requests[0]?.url ?? "");
    expect(url.pathname).toBe("/api/v1/tenants/42/members");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: "student name",
      page: "2",
      page_size: "10",
    });
  });

  it("M-02 omits an empty member query and absent pagination", async () => {
    const { client, requests } = mockClient(() =>
      json({ success: true, data: { members: [], total: 0, page: 1, page_size: 20 } }),
    );

    await client.withWorkspace(42).workspaces.listMembers({ q: "" });

    expect(new URL(requests[0]?.url ?? "").search).toBe("");
  });

  it("M-03 directly adds an already registered member", async () => {
    const { client, requests } = mockClient(() =>
      json({ success: true, data: MEMBER }, { status: 201 }),
    );

    const result = await client.withWorkspace(42).workspaces.addMemberDirectly({
      email: "student@example.com",
      role: "contributor",
    });

    expect(result).toEqual(MEMBER);
    expect(requests[0]?.method).toBe("POST");
    await expect(requests[0]?.json()).resolves.toEqual({
      email: "student@example.com",
      role: "contributor",
    });
  });

  it("M-04 updates a role and encodes the user ID", async () => {
    const { client, requests } = mockClient(() => json({ success: true }));

    await expect(
      client.withWorkspace(42).workspaces.updateMemberRole("user/2", "admin"),
    ).resolves.toBeUndefined();

    expect(requests[0]?.method).toBe("PUT");
    expect(requests[0]?.url).toBe("https://weknora.test/api/v1/tenants/42/members/user%2F2");
    await expect(requests[0]?.json()).resolves.toEqual({ role: "admin" });
  });

  it("M-05 removes a member and encodes the user ID", async () => {
    const { client, requests } = mockClient(() => json({ success: true }));

    await expect(
      client.withWorkspace(42).workspaces.removeMember("user/2"),
    ).resolves.toBeUndefined();

    expect(requests[0]?.method).toBe("DELETE");
    expect(requests[0]?.url).toBe("https://weknora.test/api/v1/tenants/42/members/user%2F2");
  });

  it("M-06 leaves only as the current user and accepts no target ID", async () => {
    const { client, requests } = mockClient(() => json({ success: true }));

    await expect(client.withWorkspace(42).workspaces.leave()).resolves.toBeUndefined();

    expect(requests[0]?.method).toBe("POST");
    expect(requests[0]?.url).toBe("https://weknora.test/api/v1/tenants/42/leave");
  });

  it.each([
    ["M-07", 404, "user_not_found"],
    ["M-08", 409, "membership_exists"],
    ["M-10", 403, "owner_required"],
  ])("%s preserves direct-add errors", async (_id, status, code) => {
    const { client } = mockClient(() => apiError(status, code, "member mutation failed"));

    const error = await caughtApiError(
      client.withWorkspace(42).workspaces.addMemberDirectly({
        email: "student@example.com",
        role: "viewer",
      }),
    );

    expect(error).toMatchObject({ status, code });
  });

  it.each([
    ["demote", (client: WeKnoraClient) => client.workspaces.updateMemberRole("owner-1", "admin")],
    ["remove", (client: WeKnoraClient) => client.workspaces.removeMember("owner-1")],
    ["leave", (client: WeKnoraClient) => client.workspaces.leave()],
  ])("M-09 preserves last-owner conflict on %s", async (_operation, invoke) => {
    const { client } = mockClient(() =>
      apiError(409, "last_owner", "Tenant must retain an active owner"),
    );

    const error = await caughtApiError(invoke(client.withWorkspace(42)));

    expect(error).toMatchObject({ status: 409, code: "last_owner" });
  });

  it("rejects an empty member ID without sending a request", async () => {
    const { client, requests } = mockClient(() => json({ success: true }));

    await expect(client.withWorkspace(42).workspaces.removeMember("  ")).rejects.toThrow(
      "userId is required",
    );
    expect(requests).toHaveLength(0);
  });
});

describe("WorkspacesApi invitations", () => {
  it("I-01 lists pending invitations without include_terminal by default", async () => {
    const { client, requests } = mockClient(() =>
      json({
        success: true,
        data: { invitations: [INVITATION], total: 1, page: 1, page_size: 20 },
      }),
    );

    const result = await client.withWorkspace(42).workspaces.listInvitations();

    expect(result).toEqual({ invitations: [INVITATION], total: 1, page: 1, page_size: 20 });
    expect(new URL(requests[0]?.url ?? "").searchParams.has("include_terminal")).toBe(false);
  });

  it("I-02 includes terminal invitation history and pagination", async () => {
    const { client, requests } = mockClient(() =>
      json({ success: true, data: { invitations: [], total: 0, page: 2, page_size: 5 } }),
    );

    await client.withWorkspace(42).workspaces.listInvitations({
      include_terminal: true,
      page: 2,
      page_size: 5,
    });

    expect(Object.fromEntries(new URL(requests[0]?.url ?? "").searchParams)).toEqual({
      include_terminal: "true",
      page: "2",
      page_size: "5",
    });
  });

  it("I-03 creates a pending invitation for a registered user", async () => {
    const { client, requests } = mockClient(() =>
      json({ success: true, data: INVITATION }, { status: 201 }),
    );

    const result = await client.withWorkspace(42).workspaces.inviteMember({
      email: "student@example.com",
      role: "contributor",
      message: "Welcome",
    });

    expect(result).toEqual(INVITATION);
    expect(requests[0]?.url).toBe("https://weknora.test/api/v1/tenants/42/invitations");
    await expect(requests[0]?.json()).resolves.toEqual({
      email: "student@example.com",
      role: "contributor",
      message: "Welcome",
    });
  });

  it.each([
    ["pending invitation exists", "pending_invitation_exists"],
    ["already a member", "already_member"],
  ])("I-04 preserves invitation conflict when %s", async (_scenario, code) => {
    const { client } = mockClient(() => apiError(409, code, "invitation conflict"));

    const error = await caughtApiError(
      client.withWorkspace(42).workspaces.inviteMember({
        email: "student@example.com",
        role: "viewer",
      }),
    );

    expect(error).toMatchObject({ status: 409, code });
  });

  it("I-05 revokes an invitation and resolves void", async () => {
    const { client, requests } = mockClient(() => json({ success: true }));

    await expect(client.withWorkspace(42).workspaces.revokeInvitation(9)).resolves.toBeUndefined();

    expect(requests[0]?.method).toBe("DELETE");
    expect(requests[0]?.url).toBe("https://weknora.test/api/v1/tenants/42/invitations/9");
  });

  it.each([
    ["I-06", 404, "invitation_not_found"],
    ["I-07", 409, "invitation_not_pending"],
  ])("%s preserves invitation revoke errors", async (_id, status, code) => {
    const { client } = mockClient(() => apiError(status, code, "revoke failed"));

    const error = await caughtApiError(client.withWorkspace(42).workspaces.revokeInvitation(9));

    expect(error).toMatchObject({ status, code });
  });

  it("I-08 creates a multi-use invite link", async () => {
    const link = {
      ...INVITATION,
      invitee_user_id: "",
      invite_url: "https://weknora.test/register?token=secret",
      is_share_link: true,
      accepted_count: 0,
    };
    const { client, requests } = mockClient(() =>
      json({ success: true, data: link }, { status: 201 }),
    );

    const result = await client.withWorkspace(42).workspaces.createInviteLink({
      role: "viewer",
      message: "Course participants",
    });

    expect(result).toMatchObject({ is_share_link: true, invite_url: link.invite_url });
    expect(requests[0]?.url).toBe("https://weknora.test/api/v1/tenants/42/invite-links");
    await expect(requests[0]?.json()).resolves.toEqual({
      role: "viewer",
      message: "Course participants",
    });
  });

  it("I-09 lists the current user's invitations without Workspace scope", async () => {
    const { client, requests } = mockClient(() =>
      json({ success: true, data: { invitations: [INVITATION], total: 1 } }),
    );

    const result = await client.workspaces.listMyInvitations({ include_terminal: true });

    expect(result).toEqual({ invitations: [INVITATION], total: 1 });
    expect(requests[0]?.url).toBe(
      "https://weknora.test/api/v1/me/invitations?include_terminal=true",
    );
    expect(requests[0]?.headers.get("X-Tenant-ID")).toBeNull();
  });

  it("I-10 returns only the pending invitation count", async () => {
    const { client, requests } = mockClient(() =>
      json({ success: true, data: { pending_count: 3 } }),
    );

    await expect(client.workspaces.countMyPendingInvitations()).resolves.toBe(3);
    expect(requests[0]?.url).toBe("https://weknora.test/api/v1/me/invitations/pending-count");
  });

  it("I-11 accepts an invitation and unwraps the membership", async () => {
    const membership = {
      tenant_id: 42,
      role: "contributor",
      status: "active",
      joined_at: "2026-07-24T11:00:00Z",
    };
    const { client, requests } = mockClient(() => json({ success: true, data: { membership } }));

    const result = await client.workspaces.acceptInvitation(9);

    expect(result).toEqual(membership);
    expect(requests[0]?.method).toBe("POST");
    expect(requests[0]?.url).toBe("https://weknora.test/api/v1/me/invitations/9/accept");
  });

  it("I-12 declines an invitation and resolves void", async () => {
    const { client, requests } = mockClient(() => json({ success: true }));

    await expect(client.workspaces.declineInvitation(9)).resolves.toBeUndefined();

    expect(requests[0]?.method).toBe("POST");
    expect(requests[0]?.url).toBe("https://weknora.test/api/v1/me/invitations/9/decline");
  });

  it.each([
    ["I-13", 403, "invitation_forbidden"],
    ["I-14", 409, "invitation_expired"],
  ])("%s preserves inbox mutation errors", async (_id, status, code) => {
    const { client } = mockClient(() => apiError(status, code, "inbox mutation failed"));

    const error = await caughtApiError(client.workspaces.acceptInvitation(9));

    expect(error).toMatchObject({ status, code });
  });

  it("I-15 does not switch or query identity after accepting an invitation", async () => {
    const { client, requests } = mockClient(() =>
      json({
        success: true,
        data: {
          membership: {
            tenant_id: 42,
            role: "viewer",
            status: "active",
            joined_at: "2026-07-24T11:00:00Z",
          },
        },
      }),
    );

    await client.workspaces.acceptInvitation(9);

    expect(requests).toHaveLength(1);
    expect(requests[0]?.url.endsWith("/me/invitations/9/accept")).toBe(true);
  });

  it("rejects invalid invitation IDs without sending a request", async () => {
    const { client, requests } = mockClient(() => json({ success: true }));

    await expect(client.workspaces.acceptInvitation(0)).rejects.toThrow(
      "invitationId must be a positive safe integer",
    );
    await expect(client.withWorkspace(42).workspaces.revokeInvitation(Number.NaN)).rejects.toThrow(
      "invitationId must be a positive safe integer",
    );
    expect(requests).toHaveLength(0);
  });
});
