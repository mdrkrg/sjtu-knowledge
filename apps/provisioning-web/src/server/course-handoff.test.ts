import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { courseHandoff } from "./course-handoff";

const redeemed = { context_id: "ctx-B", route: "route-B" };
const request = (query = "ticket=once") =>
  new Request(`https://portal.test/provisioning/api/course-entry/handoff?${query}`);
const lookup = vi.fn(async (_context: string): Promise<string | null> => "2");
const send = vi.fn<typeof fetch>();

describe("native course handoff", () => {
  beforeEach(() => {
    vi.stubEnv("WEKNORA_BASE_URL", "http://internal/wk");
    vi.stubEnv("WEKNORA_FRONTEND_URL", "https://native.test/wk");
    vi.stubEnv("LTI_HANDOFF_SHARED_SECRET", "shared");
    lookup.mockReset().mockResolvedValue("2");
    send.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("routes only the verified context and delivers only a completion code", async () => {
    send
      .mockResolvedValueOnce(Response.json(redeemed))
      .mockResolvedValueOnce(Response.json({ code: "bound-code" }));
    const response = await courseHandoff(
      request("ticket=once&tenant_id=1&context_id=A&return_url=https://other.test"),
      lookup,
      send,
    );
    expect(lookup).toHaveBeenCalledWith("ctx-B");
    expect(
      send.mock.calls.map(([url, init]) => [
        String(url),
        init?.redirect,
        init?.headers,
        JSON.parse(String(init?.body)),
      ]),
    ).toEqual([
      [
        "http://internal/wk/lti/course/redeem",
        "error",
        expect.objectContaining({ Authorization: "Bearer shared" }),
        { ticket: "once" },
      ],
      [
        "http://internal/wk/lti/course/confirm",
        "error",
        expect.objectContaining({ Authorization: "Bearer shared" }),
        { tenant_id: 2, route: "route-B" },
      ],
    ]);
    expect(response.status).toBe(303);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.has("set-cookie")).toBe(false);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.href.split("#")[0]).toBe("https://native.test/wk/");
    expect(location.hash).toBe("#course_lti_code=bound-code");
  });

  it.each([
    "",
    "ticket=",
    "ticket=a&ticket=b",
  ])("does not redeem invalid query %s", async (query) => {
    expect((await courseHandoff(request(query), lookup, send)).status).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ["LTI_HANDOFF_SHARED_SECRET", ""],
    ["WEKNORA_BASE_URL", ""],
    ["WEKNORA_FRONTEND_URL", "http://public.test"],
  ])("rejects invalid %s before consuming the ticket", async (key, value) => {
    vi.stubEnv(key, value);
    expect((await courseHandoff(request(), lookup, send)).status).toBe(503);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([410, 403, 500])("blocks redeem %i without querying grants", async (status) => {
    send.mockResolvedValueOnce(new Response("upstream private detail", { status }));
    const res = await courseHandoff(request(), lookup, send);
    expect(res.status).toBe(status === 410 ? 410 : 502);
    expect(res.headers.has("location")).toBe(false);
    expect(await res.text()).not.toContain("upstream private detail");
    expect(lookup).not.toHaveBeenCalled();
  });

  it.each([
    [null, "2"],
    ["ctx", null],
    ["ctx", "9007199254740993"],
    ["ctx", "2e1"],
  ])("fails closed for context %s mapped to %s", async (context_id, mapping) => {
    send.mockResolvedValueOnce(Response.json({ ...redeemed, context_id }));
    lookup.mockResolvedValueOnce(mapping);
    const res = await courseHandoff(request(), lookup, send);
    expect(res.status).toBe(context_id === null ? 502 : 404);
    expect(res.headers.has("location")).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    () => new Response(null, { status: 403 }),
    () => Response.json({}),
  ])("does not redirect without a confirmed code", async (makeResponse) => {
    send.mockResolvedValueOnce(Response.json(redeemed)).mockResolvedValueOnce(makeResponse());
    const res = await courseHandoff(request(), lookup, send);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.headers.has("location")).toBe(false);
    expect(res.headers.has("set-cookie")).toBe(false);
  });
});
