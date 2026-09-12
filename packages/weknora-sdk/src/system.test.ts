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
      apiKey: "platform-key",
      fetch,
    }),
  };
}

describe("SystemApi", () => {
  it("creates a user under the api/v1 prefix without a tenant header", async () => {
    const { requests, client } = mockClient(() =>
      json({ user: { id: "u-9" }, generated_password: "pw" }),
    );

    const result = await client.system.createUser({
      username: "teacher",
      email: "teacher@sjtu.edu.cn",
    });

    expect(result).toEqual({ user: { id: "u-9" }, generated_password: "pw" });
    const request = requests[0]!;
    expect(request.method).toBe("POST");
    expect(request.url).toBe("https://weknora.test/api/v1/system/admin/users/create");
    expect(request.headers.has("X-Tenant-ID")).toBe(false);
    expect(await request.json()).toEqual({ username: "teacher", email: "teacher@sjtu.edu.cn" });
  });

  it("resolves duplicate identities with the existing user", async () => {
    const { client } = mockClient(() => json({ user: { id: "u-9" } }));

    const result = await client.system.createUser({
      username: "t",
      email: "t@sjtu.edu.cn",
    });

    expect(result).toEqual({ user: { id: "u-9" } });
  });

  it("propagates partial identity conflicts as 409", async () => {
    const { client } = mockClient(() =>
      json(
        { error: "email and username refer to conflicting existing identities" },
        { status: 409 },
      ),
    );

    const error = await client.system
      .createUser({ username: "alice", email: "bob@sjtu.edu.cn" })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(WeKnoraApiError);
    expect(error).toMatchObject({
      name: "WeKnoraApiError",
      status: 409,
      message: "email and username refer to conflicting existing identities",
    });
  });

  it("propagates validation 400 responses", async () => {
    const { client } = mockClient(() => json({ message: "password too weak" }, { status: 400 }));

    const error = await client.system
      .createUser({ username: "t", email: "t@sjtu.edu.cn" })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(WeKnoraApiError);
    expect(error).toMatchObject({ name: "WeKnoraApiError", status: 400 });
    expect((error as WeKnoraApiError).details).toEqual({ message: "password too weak" });
  });
});
