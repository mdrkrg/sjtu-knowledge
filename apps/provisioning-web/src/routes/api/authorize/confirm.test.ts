import { CanvasApiError } from "@sjtu-knowledge/provisioning-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  resolveSession: vi.fn(),
  loadCredentialCandidates: vi.fn(),
  selectCanvasCredential: vi.fn(),
  getCanvasTeacherProfile: vi.fn(),
  listCanvasTeacherCourses: vi.fn(),
  authorizeCourses: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({
  resolvePortalSession: fixture.resolveSession,
  portalAuthRequiredResponse: () => new Response(null, { status: 401 }),
}));
vi.mock("@/server/auth/canvas-credential", () => ({
  loadCredentialCandidates: fixture.loadCredentialCandidates,
  selectCanvasCredential: fixture.selectCanvasCredential,
}));
vi.mock(import("@/server/canvas/client"), async (importOriginal) => ({
  ...(await importOriginal()),
  getCanvasTeacherProfile: fixture.getCanvasTeacherProfile,
  listCanvasTeacherCourses: fixture.listCanvasTeacherCourses,
}));
vi.mock("@/server/provisioning/authorize", () => ({ authorizeCourses: fixture.authorizeCourses }));
vi.mock("@/server/provisioning/postgres-store", () => ({
  PostgresAuthorizationStore: class {},
}));
vi.mock("@/server/logger", async () => {
  const { mockPortalLogger } = await import("@/server/test-support/logger");
  return mockPortalLogger();
});

import { lastLog } from "@/server/test-support/logger";
import { POST } from "./confirm";

const identity = {
  id: "session-1",
  canvasUserId: "7",
  email: "teacher@sjtu.edu.cn",
  sisUserId: null,
};
const candidate = {
  source: "temporary" as const,
  accessToken: "token",
  refreshToken: "refresh",
  expiresAt: null,
  transactionId: "tx-1",
};

beforeEach(() => {
  process.env.APP_PUBLIC_ORIGIN = "http://localhost";
  vi.clearAllMocks();
  fixture.resolveSession.mockResolvedValue(identity);
  fixture.loadCredentialCandidates.mockResolvedValue({
    durable: null,
    temporary: candidate,
    authorizationTransactionId: "tx-1",
  });
  fixture.selectCanvasCredential.mockResolvedValue({
    candidate,
    value: [
      { id: 42, name: "Course", code: "C", termId: "1", termName: "Term", sisCourseId: null },
    ],
  });
  fixture.authorizeCourses.mockResolvedValue({ deferred: false });
});

function confirmRequest(origin = "http://localhost"): Parameters<typeof POST>[0] {
  return {
    request: new Request("http://localhost/api/authorize/confirm", {
      method: "POST",
      headers: { origin },
      body: JSON.stringify({ courseIds: [42] }),
    }),
  };
}

describe("Authorize confirm route", () => {
  it("rejects a request whose Origin is not the configured public origin", async () => {
    const response = await POST(confirmRequest("https://evil.test"));

    expect(response.status).toBe(403);
    expect(fixture.resolveSession).not.toHaveBeenCalled();
  });

  it("reports a deferred confirmation in the accepted body", async () => {
    fixture.authorizeCourses.mockResolvedValue({ deferred: true });

    const response = await POST(confirmRequest());

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ accepted: [42], deferred: true });
  });

  it("seeds the consent-time sis user id into the authorization input", async () => {
    fixture.getCanvasTeacherProfile.mockResolvedValue({
      id: 7,
      primaryEmail: "teacher@sjtu.edu.cn",
      displayName: "Teacher",
      sisUserId: "1001",
    });

    const response = await POST(confirmRequest());

    expect(response.status).toBe(202);
    expect(fixture.getCanvasTeacherProfile).toHaveBeenCalledWith("token");
    expect(fixture.authorizeCourses).toHaveBeenCalledTimes(1);
    const input = fixture.authorizeCourses.mock.calls[0][1];
    expect(input.teacherSisUserId).toBe("1001");
    expect(input.teacherEmail).toBe("teacher@sjtu.edu.cn");
    expect(input.portalIdentity.sessionId).toBe("session-1");
  });

  it("prefers the session sis id over a fresh profile read", async () => {
    fixture.resolveSession.mockResolvedValue({ ...identity, sisUserId: "1001" });
    fixture.getCanvasTeacherProfile.mockResolvedValue({
      id: 7,
      primaryEmail: "teacher@sjtu.edu.cn",
      displayName: "Teacher",
      sisUserId: "9999",
    });

    const response = await POST(confirmRequest());

    expect(response.status).toBe(202);
    expect(fixture.getCanvasTeacherProfile).not.toHaveBeenCalled();
    expect(fixture.authorizeCourses.mock.calls[0][1].teacherSisUserId).toBe("1001");
  });

  it("degrades to a null sis user id when Canvas omits the field", async () => {
    fixture.getCanvasTeacherProfile.mockResolvedValue({
      id: 7,
      primaryEmail: "teacher@sjtu.edu.cn",
      displayName: "Teacher",
      sisUserId: null,
    });

    const response = await POST(confirmRequest());

    expect(response.status).toBe(202);
    expect(fixture.authorizeCourses.mock.calls[0][1].teacherSisUserId).toBeNull();
  });

  it("does not block authorization when the profile call fails", async () => {
    fixture.getCanvasTeacherProfile.mockRejectedValue(new Error("canvas down"));

    const response = await POST(confirmRequest());

    expect(response.status).toBe(202);
    expect(fixture.authorizeCourses.mock.calls[0][1].teacherSisUserId).toBeNull();
    expect(lastLog("debug")?.event).toBe("authorize.sis_capture_failed");
  });

  it("logs credential selection failures as auth-required conflicts", async () => {
    fixture.selectCanvasCredential.mockRejectedValue(new CanvasApiError("rejected", 401));

    const response = await POST(confirmRequest());

    expect(response.status).toBe(409);
    expect(lastLog("warn")?.event).toBe("authorize.credential_selection_failed");
  });

  it.each([
    new CanvasApiError("Forbidden", 403),
    new CanvasApiError("refresh rejected with 401", 401, "invalid_client"),
  ])("does not ask for OAuth or record consent on $message", async (error) => {
    fixture.selectCanvasCredential.mockRejectedValue(error);

    const response = await POST(confirmRequest());

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: "CANVAS_UNAVAILABLE" });
    expect(fixture.authorizeCourses).not.toHaveBeenCalled();
  });

  it("returns a logged 500 when the authorization command fails", async () => {
    fixture.authorizeCourses.mockRejectedValue(new Error("database unavailable"));

    const response = await POST(confirmRequest());

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "INTERNAL_ERROR" });
    expect(lastLog("error")?.event).toBe("authorize.failed");
  });

  it("returns a logged 500 when the session lookup fails", async () => {
    fixture.resolveSession.mockRejectedValue(new Error("database unavailable"));

    const response = await POST(confirmRequest());

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "INTERNAL_ERROR" });
    expect(lastLog("error")?.event).toBe("authorize.failed");
  });

  it("returns a logged 500 when loading credential candidates fails", async () => {
    fixture.loadCredentialCandidates.mockRejectedValue(new Error("database unavailable"));

    const response = await POST(confirmRequest());

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "INTERNAL_ERROR" });
    expect(lastLog("error")?.event).toBe("authorize.failed");
  });
});
