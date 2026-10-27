import { describe, expect, it } from "vitest";
import { formatTime } from "./format-time";

describe("formatTime", () => {
  it("renders one localized format for every surface", () => {
    const rendered = formatTime("2026-08-20T10:00:00.000Z");

    expect(rendered).toBe(
      new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" }).format(
        new Date("2026-08-20T10:00:00.000Z"),
      ),
    );
    expect(rendered).toMatch(/2026/);
  });

  it("reads an absent or unparseable timestamp as a dash", () => {
    expect(formatTime(null)).toBe("—");
    expect(formatTime(undefined)).toBe("—");
    expect(formatTime("")).toBe("—");
    expect(formatTime("not-a-date")).toBe("—");
  });
});
