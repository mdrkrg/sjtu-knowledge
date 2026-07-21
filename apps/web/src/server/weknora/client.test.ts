import { afterEach, describe, expect, it, vi } from "vitest";

const loginResponse = {
  success: true,
  memberships: [],
  token: "access-1",
  refresh_token: "refresh-1",
};

const configure = (): void => {
  process.env.WEKNORA_BASE_URL = "https://weknora.test";
  process.env.WEKNORA_EMAIL = "alice@example.com";
  process.env.WEKNORA_PASSWORD = "pw";
};

const json = (data: unknown, init?: ResponseInit): Response =>
  new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  delete process.env.WEKNORA_BASE_URL;
  delete process.env.WEKNORA_EMAIL;
  delete process.env.WEKNORA_PASSWORD;
});

describe("getConfiguredWeKnoraService", () => {
  it("logs in once for concurrent callers and uses its bearer token", async () => {
    configure();
    const requests: Request[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      requests.push(request.clone());
      if (request.url.endsWith("/auth/login")) return json(loginResponse);
      return json({ success: true, data: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { getConfiguredWeKnoraService } = await import("./client");

    const [first, second] = await Promise.all([
      getConfiguredWeKnoraService(),
      getConfiguredWeKnoraService(),
    ]);
    await first.client.knowledgeBases.list();

    expect(first).toBe(second);
    const loginRequests = requests.filter(
      (request) => request.url === "https://weknora.test/api/v1/auth/login",
    );
    expect(loginRequests).toHaveLength(1);
    await expect(loginRequests[0]?.json()).resolves.toEqual({
      email: "alice@example.com",
      password: "pw",
    });
    expect(requests[1]?.headers.get("Authorization")).toBe("Bearer access-1");
  });

  it("allows a later getter to retry after login fails", async () => {
    configure();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ success: false, error: "unauthorized" }, { status: 401 }))
      .mockResolvedValueOnce(json(loginResponse));
    vi.stubGlobal("fetch", fetchMock);
    const { getConfiguredWeKnoraService } = await import("./client");

    await expect(getConfiguredWeKnoraService()).rejects.toThrow();
    await expect(getConfiguredWeKnoraService()).resolves.toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("requires every configured credential", async () => {
    const { getConfiguredWeKnoraService } = await import("./client");

    await expect(getConfiguredWeKnoraService()).rejects.toThrow(
      "WEKNORA_BASE_URL, WEKNORA_EMAIL, and WEKNORA_PASSWORD must be configured",
    );
  });
});
