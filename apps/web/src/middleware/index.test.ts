import { describe, expect, it } from "vitest";
import { normalizeApiRoute, requestLogLevel } from "@/server/request-logging";

describe("request logging middleware", () => {
  it("normalizes resource IDs and excludes query strings", () => {
    expect(normalizeApiRoute("/api/sessions/one/messages")).toBe(
      "/api/sessions/:sessionId/messages",
    );
    expect(normalizeApiRoute("/api/knowledge-bases/kb/documents/doc/status")).toBe(
      "/api/knowledge-bases/:knowledgeBaseId/documents/:documentId/status",
    );
    expect(normalizeApiRoute("/api/unknown/private-id")).toBe("/api/:unmatched");
  });

  it("maps response statuses to operational severity", () => {
    expect(requestLogLevel(200)).toBe("info");
    expect(requestLogLevel(400)).toBe("info");
    expect(requestLogLevel(403)).toBe("warn");
    expect(requestLogLevel(409)).toBe("warn");
    expect(requestLogLevel(413)).toBe("warn");
    expect(requestLogLevel(500)).toBe("error");
    expect(requestLogLevel(504)).toBe("error");
  });
});
