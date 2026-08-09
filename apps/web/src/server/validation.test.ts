import { WeKnoraApiError } from "@sjtu-knowledge/weknora-sdk";
import { TimeoutError } from "ky";
import { describe, expect, it } from "vitest";
import {
  chatRequestSchema,
  createKnowledgeBaseSchema,
  createSessionSchema,
  errorResponse,
  parseJson,
  parseOptionalAttempt,
  parsePositiveId,
  parseUuid,
  parseWorkspaceId,
  parseWorkspacePage,
  parseWorkspacePageSize,
  switchWorkspaceSchema,
  updateKnowledgeBaseSchema,
  ValidationError,
} from "./validation";
import { ActiveWorkspaceDeleteForbiddenError, WorkspaceAuthorizationError } from "./weknora/errors";

describe("workspace ID validation", () => {
  it("accepts canonical positive safe-integer text", () => {
    expect(parseWorkspaceId("10001")).toBe(10001);
    expect(createSessionSchema.parse({ workspace_id: "10001" }).workspace_id).toBe("10001");
  });

  it.each([
    "",
    "0",
    "01",
    " 1",
    "+1",
    "1.0",
    "1e3",
    "9007199254740992",
  ])("rejects non-canonical workspace text %j", (value) => {
    expect(() => parseWorkspaceId(value)).toThrow("Invalid workspace ID");
    expect(createSessionSchema.safeParse({ workspace_id: value }).success).toBe(false);
  });

  it("accepts only safe JSON workspace numbers for switches", () => {
    expect(switchWorkspaceSchema.safeParse({ workspace_id: 10001 }).success).toBe(true);
    for (const workspace_id of [0, -1, 1.1, Number.MAX_SAFE_INTEGER + 1, "1"]) {
      expect(switchWorkspaceSchema.safeParse({ workspace_id }).success).toBe(false);
    }
  });
});

describe("knowledge base validation", () => {
  it("trims names and defaults the type", () => {
    expect(createKnowledgeBaseSchema.parse({ name: "  图书馆  " })).toEqual({
      name: "图书馆",
      type: "document",
    });
    expect(createKnowledgeBaseSchema.parse({ name: "FAQ", type: "faq" }).type).toBe("faq");
  });

  it.each(["", " ", "a".repeat(121)])("rejects invalid name %j", (name) => {
    expect(createKnowledgeBaseSchema.safeParse({ name }).success).toBe(false);
    expect(updateKnowledgeBaseSchema.safeParse({ name }).success).toBe(false);
  });

  it("accepts one through 120 name characters", () => {
    expect(createKnowledgeBaseSchema.safeParse({ name: "a" }).success).toBe(true);
    expect(createKnowledgeBaseSchema.safeParse({ name: "a".repeat(120) }).success).toBe(true);
  });

  it("rejects unknown writes, immutable types, and empty updates", () => {
    expect(createKnowledgeBaseSchema.safeParse({ name: "x", extra: true }).success).toBe(false);
    expect(updateKnowledgeBaseSchema.safeParse({ type: "faq" }).success).toBe(false);
    expect(updateKnowledgeBaseSchema.safeParse({}).success).toBe(false);
  });
});

describe("chat retrieval scope validation", () => {
  it.each([
    { message: "question", tag_ids: ["tag-a"] },
    { message: "question", knowledge_base_ids: ["kb-a"], tag_ids: ["tag-a"] },
  ])("rejects non-empty bare tag IDs without one explicit knowledge base", (input) => {
    expect(chatRequestSchema.safeParse(input).success).toBe(false);
  });

  it("accepts empty tag IDs and compatible scoped combinations", () => {
    expect(chatRequestSchema.safeParse({ message: "question", tag_ids: [] }).success).toBe(true);
    expect(
      chatRequestSchema.safeParse({
        message: "question",
        knowledge_base_id: "kb-a",
        knowledge_base_ids: ["kb-a"],
        knowledge_ids: ["knowledge-a"],
        tag_ids: ["tag-a"],
        mentioned_items: [{ id: "tag-b", type: "tag", kb_id: "kb-a" }],
      }).success,
    ).toBe(true);
  });
});

describe("request parsing", () => {
  it("parses valid JSON and reports malformed or invalid bodies", async () => {
    await expect(
      parseJson(
        new Request("http://test", { body: '{"name":"A"}', method: "POST" }),
        updateKnowledgeBaseSchema,
      ),
    ).resolves.toEqual({ name: "A" });
    await expect(
      parseJson(
        new Request("http://test", { body: "{", method: "POST" }),
        updateKnowledgeBaseSchema,
      ),
    ).rejects.toThrow("Invalid JSON body");
    await expect(
      parseJson(
        new Request("http://test", { body: "{}", method: "POST" }),
        updateKnowledgeBaseSchema,
      ),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("validates route IDs, optional attempts, and pagination defaults", () => {
    const id = "b0633685-1a7d-4cc4-9553-ef058e9c0f49";
    expect(parseUuid(id)).toBe(id);
    expect(parsePositiveId("7", "document ID")).toBe(7);
    expect(parseOptionalAttempt(new URLSearchParams("attempt=2"))).toBe(2);
    expect(parseOptionalAttempt(new URLSearchParams())).toBeUndefined();
    expect(parseWorkspacePage(null)).toBe(1);
    expect(parseWorkspacePageSize(null)).toBe(20);
    expect(() => parseUuid("not-a-uuid")).toThrow("Invalid UUID");
    expect(() => parsePositiveId("0", "document ID")).toThrow("Invalid document ID");
    expect(() => parseOptionalAttempt(new URLSearchParams("attempt=1&attempt=2"))).toThrow(
      "Invalid attempt",
    );
    expect(() => parseWorkspacePage("0")).toThrow("Invalid page");
    expect(() => parseWorkspacePageSize("101")).toThrow("Invalid page size");
  });
});
describe("WeKnora error mapping", () => {
  it.each([
    [400, 400, "PROVIDER_ERROR", false],
    [403, 403, "PROVIDER_ERROR", false],
    [404, 404, "PROVIDER_ERROR", false],
    [409, 409, "PROVIDER_CONFLICT", false],
    [413, 413, "PROVIDER_ERROR", false],
    [408, 504, "PROVIDER_ERROR", true],
    [422, 502, "PROVIDER_ERROR", true],
    [500, 502, "PROVIDER_ERROR", true],
  ])("maps upstream status %i to %i", async (upstream, expectedStatus, expectedCode, retryable) => {
    const response = errorResponse(new WeKnoraApiError("upstream", upstream));
    expect(response.status).toBe(expectedStatus);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: { code: expectedCode, message: "upstream", retryable },
    });
  });

  it("preserves workspace conflict codes", async () => {
    const response = errorResponse(new WeKnoraApiError("Keep one owner", 409, "last_owner"));
    await expect(response.json()).resolves.toMatchObject({ error: { code: "last_owner" } });
  });

  it("maps Ky timeouts to a gateway timeout", () => {
    expect(errorResponse(new TimeoutError(new Request("https://weknora.test"))).status).toBe(504);
  });

  it.each([
    ["InvalidCursorError", "cursor", 400, "INVALID_CURSOR"],
    ["SessionNotFoundError", "missing", 404, "SESSION_NOT_FOUND"],
    ["SessionBusyError", "busy", 409, "SESSION_BUSY"],
  ])("maps %s domain failures", async (name, message, status, code) => {
    const error = new Error(message);
    error.name = name;
    const response = errorResponse(error);
    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toMatchObject({ error: { code } });
  });

  it.each([
    ["Workspace not found: 7", 404, "WORKSPACE_NOT_FOUND"],
    ["Session not found", 404, "SESSION_NOT_FOUND"],
    ["Session already exists", 409, "SESSION_BUSY"],
    ["Session busy", 409, "SESSION_BUSY"],
  ])("maps message-based domain failure %j", async (message, status, code) => {
    const response = errorResponse(new Error(message));
    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toMatchObject({ error: { code } });
  });

  it("hides unrecognized internal failures", async () => {
    const response = errorResponse(new Error("database password leaked"));
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "Internal server error",
        retryable: false,
      },
    });
  });

  it("maps active workspace deletion to a stable non-retryable conflict", async () => {
    const response = errorResponse(new ActiveWorkspaceDeleteForbiddenError());
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: {
        code: "ACTIVE_WORKSPACE_DELETE_FORBIDDEN",
        message: "请先切换到其他 Workspace",
        retryable: false,
      },
    });
  });

  it("separates workspace authorization from CSRF rejection", async () => {
    const response = errorResponse(new WorkspaceAuthorizationError());
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: {
        code: "WORKSPACE_FORBIDDEN",
        message: "Workspace write access required",
        retryable: false,
      },
    });
  });
});
