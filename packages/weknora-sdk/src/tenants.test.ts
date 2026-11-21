import { describe, expect, it } from "vitest";
import { WeKnoraClient } from "./index.js";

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
      apiKey: "platform-key",
      fetch,
    }),
  };
}

describe("TenantsApi", () => {
  it("creates a tenant without an X-Tenant-ID header", async () => {
    const { requests, client } = mockClient(() =>
      json({ success: true, data: { id: 9, name: "course-101" } }),
    );

    const tenant = await client.tenants.create({ name: "course-101" });

    expect(tenant).toEqual({ id: 9, name: "course-101" });
    const request = requests[0]!;
    expect(request.method).toBe("POST");
    expect(request.url).toBe("https://weknora.test/api/v1/tenants");
    expect(request.headers.get("X-API-Key")).toBe("platform-key");
    expect(request.headers.has("X-Tenant-ID")).toBe(false);
    expect(await request.json()).toEqual({ name: "course-101" });
  });

  it("requires an exact external id, not the first hit from an older server", async () => {
    const key = "a:b+c";
    const row = { id: 9, name: "renamed", external_id: key };
    const { client, requests } = mockClient(() => json({ success: true, data: { items: [row] } }));
    await expect(client.tenants.getByExternalId(` ${key} `)).resolves.toEqual(row);
    expect(new URL(requests[0]!.url).searchParams.get("external_id")).toBe(key);
    await expect(client.tenants.getByExternalId("other")).rejects.toThrow("matching external_id");
    await expect(client.tenants.getByExternalId(" ")).rejects.toThrow("required");
    expect(requests).toHaveLength(2);
  });

  it("searches tenants by keyword with pagination parameters", async () => {
    const { requests, client } = mockClient(() =>
      json({
        success: true,
        data: {
          items: [{ id: 9, name: "course-101" }],
          total: 1,
          page: 1,
          page_size: 100,
        },
      }),
    );

    const result = await client.tenants.search({ keyword: "course-101", pageSize: 100 });

    expect(result).toEqual({
      items: [{ id: 9, name: "course-101" }],
      total: 1,
      page: 1,
      page_size: 100,
    });
    const request = requests[0]!;
    expect(request.method).toBe("GET");
    expect(request.url).toBe(
      "https://weknora.test/api/v1/tenants/search?keyword=course-101&page_size=100",
    );
    expect(request.headers.get("X-API-Key")).toBe("platform-key");
    expect(request.headers.has("X-Tenant-ID")).toBe(false);
  });

  it("omits empty search parameters and maps the tenant id filter", async () => {
    const { requests, client } = mockClient(() =>
      json({ success: true, data: { items: [], total: 0, page: 1, page_size: 20 } }),
    );

    await client.tenants.search({ tenantId: 7, page: 2 });

    expect(requests[0]!.url).toBe("https://weknora.test/api/v1/tenants/search?tenant_id=7&page=2");
  });

  it("propagates tenant search failures", async () => {
    const { client } = mockClient(() =>
      json({ success: false, message: "forbidden" }, { status: 403 }),
    );

    await expect(client.tenants.search({ keyword: "course-101" })).rejects.toMatchObject({
      name: "WeKnoraApiError",
      status: 403,
      message: "forbidden",
    });
  });

  it("lists every member across pages with the X-Tenant-ID header", async () => {
    const { requests, client } = mockClient((request) => {
      const page = Number(new URL(request.url).searchParams.get("page"));
      const pageOne = [{ user_id: "u1", email: "t@sjtu.edu.cn", role: "admin" }];
      const pageTwo = [{ user_id: "u2", email: "s@sjtu.edu.cn", role: "viewer" }];
      return json({
        success: true,
        data: {
          members: page === 1 ? pageOne : pageTwo,
          total: 2,
          page,
          page_size: page === 1 ? 1 : 1,
        },
      });
    });

    const members = await client.tenants.members(9);

    expect(members).toEqual([
      { user_id: "u1", email: "t@sjtu.edu.cn", role: "admin" },
      { user_id: "u2", email: "s@sjtu.edu.cn", role: "viewer" },
    ]);
    expect(requests).toHaveLength(2);
    expect(requests[0]!.url).toBe(
      "https://weknora.test/api/v1/tenants/9/members?page=1&page_size=100",
    );
    expect(requests[1]!.url).toBe(
      "https://weknora.test/api/v1/tenants/9/members?page=2&page_size=100",
    );
    for (const request of requests) {
      expect(request.headers.get("X-Tenant-ID")).toBe("9");
    }
  });

  it("adds a member with the tenant header and the role", async () => {
    const { requests, client } = mockClient(() =>
      json({ success: true, data: { user_id: "u1", email: "t@sjtu.edu.cn", role: "admin" } }),
    );

    const member = await client.tenants.addMember(9, { email: "t@sjtu.edu.cn", role: "admin" });

    expect(member.user_id).toBe("u1");
    const request = requests[0]!;
    expect(request.method).toBe("POST");
    expect(request.url).toBe("https://weknora.test/api/v1/tenants/9/members");
    expect(request.headers.get("X-Tenant-ID")).toBe("9");
    expect(await request.json()).toEqual({ email: "t@sjtu.edu.cn", role: "admin" });
  });

  it("removes a member by user id", async () => {
    const { requests, client } = mockClient(() => json({ success: true, data: null }));

    await client.tenants.removeMember(9, "u1");

    const request = requests[0]!;
    expect(request.method).toBe("DELETE");
    expect(request.url).toBe("https://weknora.test/api/v1/tenants/9/members/u1");
    expect(request.headers.get("X-Tenant-ID")).toBe("9");
  });
});
