import { describe, expect, it } from "vitest";
import { encodePath, HttpClient, searchParams, WeKnoraApiError } from "./index.js";

function json(data: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

function text(body: string, init?: ResponseInit): Response {
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/plain" },
    ...init,
  });
}

function html(body: string, init?: ResponseInit): Response {
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/html" },
    ...init,
  });
}

function raw(status: number, body?: BodyInit | null, init?: ResponseInit): Response {
  return new Response(body ?? null, { status, ...init });
}

function mockHttp(
  responder: (request: Request) => Response | Promise<Response>,
  extra?: Record<string, unknown>,
) {
  const requests: Request[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (init?.signal?.aborted) {
      throw new DOMException("The operation was aborted", "AbortError");
    }
    const request = new Request(input, init);
    requests.push(request);
    return responder(request);
  };
  const client = new HttpClient({
    baseUrl: "https://weknora.test/",
    apiKey: "test-key",
    fetch,
    ...extra,
  });
  return { client, requests };
}

describe("HttpClient", () => {
  describe("data()", () => {
    it("unwraps data from a success envelope", async () => {
      const { client } = mockHttp(() => json({ success: true, data: { id: "abc" } }));

      const result = await client.data("items");

      expect(result).toEqual({ id: "abc" });
    });

    it("handles a non-envelope object response by wrapping it as data", async () => {
      const { client } = mockHttp(() => json({ id: "abc", name: "test" }));

      const result = await client.data<{ id: string; name: string }>("items");

      expect(result).toEqual({ id: "abc", name: "test" });
    });

    it("handles a raw array response (non-envelope)", async () => {
      const { client } = mockHttp(() => json(["a", "b", "c"]));

      const result = await client.data<string[]>("items");

      expect(result).toEqual(["a", "b", "c"]);
    });

    it("handles a non-envelope primitive response", async () => {
      const { client } = mockHttp(() => json(42));

      const result = await client.data<number>("items");

      expect(result).toBe(42);
    });

    it("throws WeKnoraApiError on a success:false envelope with non-OK status", async () => {
      const { client } = mockHttp(() =>
        json({ success: false, code: "not_found", error: "resource missing" }, { status: 404 }),
      );

      const err = await client.data("items").catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({
        status: 404,
        code: "not_found",
        message: "resource missing",
      });
    });

    it("maps WeKnora's nested error envelope", async () => {
      const details = { field: "knowledge_base_ids", reason: "scope is required" };
      const { client } = mockHttp(() =>
        json(
          {
            success: false,
            error: { code: 1000, message: "invalid retrieval scope", details },
          },
          { status: 400 },
        ),
      );

      const err = await client.data("items").catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({
        status: 400,
        code: 1000,
        message: "invalid retrieval scope",
        details,
      });
    });

    it("throws WeKnoraApiError on a success:false envelope with 200 OK", async () => {
      const { client } = mockHttp(() =>
        json({ success: false, code: "validation", message: "invalid field" }, { status: 200 }),
      );

      const err = await client.data("items").catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({ status: 200, code: "validation", message: "invalid field" });
    });

    it("throws for non-OK response with a plain text body", async () => {
      const { client } = mockHttp(() => text("Service Unavailable", { status: 503 }));

      const err = await client.data("items").catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect((err as WeKnoraApiError).status).toBe(503);
      expect((err as WeKnoraApiError).details).toBe("Service Unavailable");
    });

    it("throws for non-OK response with HTML body (proxy/gateway error)", async () => {
      const { client } = mockHttp(() =>
        html("<html><body>502 Bad Gateway</body></html>", { status: 502 }),
      );

      const err = await client.data("items").catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect((err as WeKnoraApiError).status).toBe(502);
      expect((err as WeKnoraApiError).details).toContain("502");
    });

    it("throws on invalid JSON body with 200 OK", async () => {
      const { client } = mockHttp(() => text("not { json", { status: 200 }));

      const err = await client.data("items").catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect((err as WeKnoraApiError).message).toContain("invalid JSON");
    });

    it("throws on invalid JSON body with 500 status", async () => {
      const { client } = mockHttp(() => text("crash", { status: 500 }));

      const err = await client.data("items").catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect((err as WeKnoraApiError).status).toBe(500);
      expect((err as WeKnoraApiError).message).toContain("invalid JSON");
    });

    it("falls back to statusText when error message is missing from a 500 envelope", async () => {
      const { client } = mockHttp(() =>
        json(
          { success: false, code: undefined, error: undefined },
          {
            status: 500,
            statusText: "Internal Server Error",
          },
        ),
      );

      const err = await client.data("items").catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect((err as WeKnoraApiError).status).toBe(500);
      expect((err as WeKnoraApiError).message).toBe("Internal Server Error");
    });

    it("falls back to statusText when non-OK has empty text body", async () => {
      const { client } = mockHttp(() => raw(500, "", { statusText: "Internal Server Error" }));

      const err = await client.data("items").catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect((err as WeKnoraApiError).status).toBe(500);
      expect((err as WeKnoraApiError).message).toBe("Internal Server Error");
    });

    it("reads the message from a bare {error} body outside the envelope", async () => {
      const { client } = mockHttp(() =>
        json(
          { error: "email and username refer to conflicting existing identities" },
          { status: 409 },
        ),
      );

      const err = await client.data("items").catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({
        status: 409,
        message: "email and username refer to conflicting existing identities",
      });
    });

    it("reads the message from a bare {message} body outside the envelope", async () => {
      const { client } = mockHttp(() => json({ message: "password too weak" }, { status: 400 }));

      const err = await client.data("items").catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({ status: 400, message: "password too weak" });
    });
  });

  describe("void()", () => {
    it("resolves on a success envelope without data", async () => {
      const { client } = mockHttp(() => json({ success: true }));

      await expect(client.void("items/1", { method: "delete" })).resolves.toBeUndefined();
    });

    it("resolves on a 204 no-content response", async () => {
      const { client } = mockHttp(() => raw(204, null));

      await expect(client.void("items/1", { method: "delete" })).resolves.toBeUndefined();
    });

    it("resolves on a 200 empty response", async () => {
      const { client } = mockHttp(() => raw(200, ""));

      await expect(client.void("items/1", { method: "delete" })).resolves.toBeUndefined();
    });

    it("throws WeKnoraApiError on a success:false envelope", async () => {
      const { client } = mockHttp(() =>
        json({ success: false, code: "forbidden", error: "no access" }, { status: 403 }),
      );

      const err = await client
        .void("items/1", { method: "delete" })
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({ status: 403, code: "forbidden", message: "no access" });
    });

    it("throws on a non-OK empty body", async () => {
      const { client } = mockHttp(() => raw(500, "", { statusText: "Internal Server Error" }));

      const err = await client
        .void("items/1", { method: "delete" })
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect((err as WeKnoraApiError).status).toBe(500);
    });

    it("throws on non-OK with non-envelope plain text body", async () => {
      const { client } = mockHttp(() => text("forbidden", { status: 403 }));

      const err = await client
        .void("items/1", { method: "delete" })
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect((err as WeKnoraApiError).status).toBe(403);
      expect((err as WeKnoraApiError).details).toBe("forbidden");
    });
  });

  describe("response()", () => {
    it("returns the raw Response on success", async () => {
      const blob = new Blob(["pdf content"], { type: "application/pdf" });
      const { client } = mockHttp(
        () =>
          new Response(blob, {
            status: 200,
            headers: {
              "Content-Type": "application/pdf",
              "Content-Disposition": 'attachment; filename="doc.pdf"',
            },
          }),
      );

      const res = await client.response("items/1/download");

      expect(res.ok).toBe(true);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("application/pdf");
      expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="doc.pdf"');
      expect(await res.text()).toBe("pdf content");
    });

    it("returns the raw Response even for non-success envelope (2xx with success:false)", async () => {
      // response() only checks response.ok, not the envelope
      const { client } = mockHttp(() => json({ success: false }, { status: 200 }));

      const res = await client.response("items/1/download");
      expect(res.ok).toBe(true);
    });

    it("throws WeKnoraApiError on a non-OK JSON envelope", async () => {
      const { client } = mockHttp(() =>
        json({ success: false, code: "not_found", error: "missing file" }, { status: 404 }),
      );

      const err = await client
        .response("items/1/download")
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({ status: 404, code: "not_found", message: "missing file" });
    });

    it("maps nested errors for raw response requests", async () => {
      const { client } = mockHttp(() =>
        json(
          {
            success: false,
            error: { code: 1001, message: "authentication required", details: null },
          },
          { status: 401 },
        ),
      );

      const err = await client
        .response("downloads/1")
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({
        status: 401,
        code: 1001,
        message: "authentication required",
        details: null,
      });
    });

    it("throws WeKnoraApiError on non-OK with non-JSON body", async () => {
      const { client } = mockHttp(() => text("Not Found", { status: 404 }));

      const err = await client
        .response("items/1/download")
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err.status).toBe(404);
    });
  });

  describe("page()", () => {
    it("returns the full envelope with pagination fields", async () => {
      const { client } = mockHttp(() =>
        json({ success: true, data: [{ id: "a" }, { id: "b" }], total: 10, page: 1, page_size: 2 }),
      );

      const result = await client.page<{
        success: boolean;
        data: { id: string }[];
        total: number;
        page: number;
        page_size: number;
      }>("items");

      expect(result).toEqual({
        success: true,
        data: [{ id: "a" }, { id: "b" }],
        total: 10,
        page: 1,
        page_size: 2,
      });
    });

    it("wraps a non-envelope response in a synthetic envelope", async () => {
      const { client } = mockHttp(() => json([1, 2, 3]));

      const result = await client.page("items");

      expect(result).toEqual({ success: true, data: [1, 2, 3] });
    });
  });

  describe("WeKnoraApiError", () => {
    it("has correct name and instanceof behavior", () => {
      const error = new WeKnoraApiError("fail", 400, "bad_request", { extra: true });

      expect(error.name).toBe("WeKnoraApiError");
      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(WeKnoraApiError);
    });

    it("preserves details as arbitrary data", () => {
      const details = { field: "name", reason: "required" };
      const error = new WeKnoraApiError("missing", 422, "validation", details);

      expect(error.details).toEqual(details);
    });

    it("accepts numeric platform error codes", () => {
      const error = new WeKnoraApiError("invalid", 400, 1000, null);

      expect(error.code).toBe(1000);
      expect(error.details).toBeNull();
    });

    it("allows undefined code and details", () => {
      const error = new WeKnoraApiError("oops", 500);

      expect(error.code).toBeUndefined();
      expect(error.details).toBeUndefined();
    });
  });

  describe("encodePath", () => {
    it("encodes a plain string", () => {
      expect(encodePath("abc")).toBe("abc");
    });

    it("encodes a slash in the ID", () => {
      const encoded = encodePath("org/a");
      expect(encoded).toBe("org%2Fa");
      expect(encoded).not.toContain("/");
    });

    it("encodes special characters", () => {
      expect(encodePath("user@domain")).toBe("user%40domain");
    });

    it("encodes whitespace", () => {
      expect(encodePath("my id")).toBe("my%20id");
    });

    it("handles numbers", () => {
      expect(encodePath(123)).toBe("123");
    });

    it("handles unicode", () => {
      expect(encodePath("中文")).toBe("%E4%B8%AD%E6%96%87");
    });
  });

  describe("searchParams", () => {
    it("builds simple key-value pairs", () => {
      const params = searchParams({ page: 1, pageSize: 20 });

      expect(params.get("page")).toBe("1");
      expect(params.get("pageSize")).toBe("20");
      expect(params.toString()).toBe("page=1&pageSize=20");
    });

    it("repeats array values", () => {
      const params = searchParams({ ids: ["a", "b", "c"] });

      expect(params.getAll("ids")).toEqual(["a", "b", "c"]);
    });

    it("omits undefined values", () => {
      const params = searchParams({ a: "keep", b: undefined });

      expect(params.has("a")).toBe(true);
      expect(params.has("b")).toBe(false);
      expect(params.toString()).toBe("a=keep");
    });

    it("omits null values", () => {
      const params = searchParams({ a: "keep", b: null });

      expect(params.has("b")).toBe(false);
    });

    it("omits empty string values", () => {
      const params = searchParams({ a: "keep", b: "" });

      expect(params.has("b")).toBe(false);
    });

    it("handles boolean values (converts to string)", () => {
      const params = searchParams({ enabled: false, active: true });

      expect(params.get("enabled")).toBe("false");
      expect(params.get("active")).toBe("true");
    });

    it("handles the number 0 (not falsy in this context)", () => {
      const params = searchParams({ offset: 0, limit: 10 });

      expect(params.get("offset")).toBe("0");
      expect(params.get("limit")).toBe("10");
    });

    it("converts array items to strings", () => {
      const params = searchParams({ pages: [1, 2, 3] });

      expect(params.getAll("pages")).toEqual(["1", "2", "3"]);
    });
  });

  describe("request options", () => {
    it("passes per-request headers alongside base headers", async () => {
      const { client, requests } = mockHttp(() => json({ success: true, data: "ok" }));

      await client.data("items", {
        headers: { "X-Custom": "value", "X-Override": "per-request" },
      });

      const req = requests[0]!;
      expect(req.headers.get("X-API-Key")).toBe("test-key");
      expect(req.headers.get("X-Custom")).toBe("value");
      expect(req.headers.get("X-Override")).toBe("per-request");
    });

    it("forwards an AbortSignal to the underlying request", async () => {
      const controller = new AbortController();
      const { client, requests } = mockHttp(() => json({ success: true, data: "ok" }));

      await client.data("items", { signal: controller.signal });

      expect(requests[0]!.signal).toBeInstanceOf(AbortSignal);
      expect(requests[0]!.signal.aborted).toBe(false);
    });
  });
});

describe("token auth", () => {
  it("includes Authorization header and omits X-API-Key when using token", async () => {
    const { client, requests } = mockHttp(() => json({ success: true, data: [] }), {
      apiKey: undefined,
      token: "user-token",
    });

    await client.data("items");

    const req = requests[0]!;
    expect(req.headers.get("Authorization")).toBe("Bearer user-token");
    expect(req.headers.get("X-API-Key")).toBeNull();
  });
});

describe("configuration", () => {
  it("uses a custom API prefix", async () => {
    const { client, requests } = mockHttp(
      (req) => {
        return json({ success: true, data: { path: new URL(req.url).pathname } });
      },
      { apiPrefix: "custom/v2" },
    );

    const result = await client.data<{ path: string }>("entities");

    expect(requests[0]!.url).toBe("https://weknora.test/custom/v2/entities");
    expect(result.path).toBe("/custom/v2/entities");
  });

  it("strips trailing slashes from baseUrl and apiPrefix", async () => {
    const { client, requests } = mockHttp(() => json({ success: true, data: [] }), {
      apiPrefix: "/custom/",
    });

    await client.data("items");
    const path = new URL(requests[0]!.url).pathname;
    expect(path).not.toContain("//");
    expect(path.startsWith("/custom/")).toBe(true);
  });
});
