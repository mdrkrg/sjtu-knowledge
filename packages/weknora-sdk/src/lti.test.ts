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

describe("LtiApi", () => {
  it("pushes a binding with the registration reference and mapping", async () => {
    const { requests, client } = mockClient(() =>
      json({
        authority: "sis:https://canvas.test",
        external_uid: "1001",
        user_id: "u-9",
        resolved_via: "existing",
      }),
    );

    const result = await client.lti.pushBinding({
      registration_id: 1,
      external_uid: "1001",
      user_id: "u-9",
    });

    expect(result).toEqual({
      authority: "sis:https://canvas.test",
      external_uid: "1001",
      user_id: "u-9",
      resolved_via: "existing",
    });
    const request = requests[0]!;
    expect(request.method).toBe("POST");
    expect(request.url).toBe("https://weknora.test/api/v1/lti/bindings");
    expect(request.headers.has("X-Tenant-ID")).toBe(false);
    expect(await request.json()).toEqual({
      registration_id: 1,
      external_uid: "1001",
      user_id: "u-9",
    });
  });
});
