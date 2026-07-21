import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  detail: { id: "session", workspace_id: "10001" },
  rename: vi.fn(),
  remove: vi.fn(),
  fork: vi.fn(),
  authorize: vi.fn(),
}));
vi.mock("@/server/sessions/access", () => ({ authorizeSession: fixture.authorize }));
vi.mock("@/server/sessions/service", () => ({
  SessionService: class {
    rename = fixture.rename;
    delete = fixture.remove;
    fork = fixture.fork;
  },
}));

import { DELETE, GET, PATCH } from "./[sessionId]";
import { POST as fork } from "./[sessionId]/fork";

const sessionId = "00000000-0000-4000-8000-000000000001";
afterEach(() => vi.clearAllMocks());

describe("session ID routes", () => {
  it("authorizes before returning or mutating a session", async () => {
    fixture.authorize.mockResolvedValue(fixture.detail);
    fixture.rename.mockReturnValue({ id: sessionId, title: "Renamed" });
    fixture.fork.mockReturnValue(fixture.detail);
    expect((await GET({ params: { sessionId } })).status).toBe(200);
    expect(
      (
        await PATCH({
          params: { sessionId },
          request: new Request("http://localhost", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ title: "Renamed" }),
          }),
        })
      ).status,
    ).toBe(200);
    expect((await DELETE({ params: { sessionId } })).status).toBe(204);
    expect((await fork({ params: { sessionId } })).status).toBe(201);
    expect(fixture.authorize).toHaveBeenCalledTimes(4);
    expect(fixture.rename).toHaveBeenCalledAfter(fixture.authorize);
    expect(fixture.remove).toHaveBeenCalledAfter(fixture.authorize);
    expect(fixture.fork).toHaveBeenCalledAfter(fixture.authorize);
  });

  it("does not expose locally persisted data after membership loss", async () => {
    fixture.authorize.mockRejectedValue(new Error("Workspace not found: 10001"));
    expect((await GET({ params: { sessionId } })).status).toBe(404);
    expect(fixture.rename).not.toHaveBeenCalled();
  });
});
