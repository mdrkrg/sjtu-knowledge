import { describe, expect, it } from "vitest";
import { createSessionSchema, parseWorkspaceId, switchWorkspaceSchema } from "./validation";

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
