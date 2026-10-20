import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";
import { RichMessage } from "./rich-message";

afterEach(cleanup);

describe("RichMessage", () => {
  it("distinguishes control references from status badges", () => {
    render(() => (
      <p>
        <RichMessage message="点击<control>刷新状态</control>，直到显示<status>删除失败</status>。" />
      </p>
    ));

    expect(screen.getByText("刷新状态", { selector: "[data-control-pill]" })).toBeTruthy();
    const status = screen.getByText("删除失败");
    expect(status.className).toContain("portalBadge--tone_danger");
  });

  it("keeps its parts inside one inline root when the parent is a flex container", () => {
    const { container } = render(() => (
      <div style={{ display: "flex", gap: "10px" }}>
        <RichMessage message="卡片显示<status>删除失败</status>时需管理员处理。" />
      </div>
    ));

    const flex = container.firstElementChild as HTMLElement;
    // A bare fragment would hand the text runs and the badge to the flex
    // container as separate items, wrapping the sentence apart.
    expect(flex.childElementCount).toBe(1);
    expect([...flex.childNodes].some((node) => node.nodeType === Node.TEXT_NODE)).toBe(false);
    expect(flex.textContent).toBe("卡片显示删除失败时需管理员处理。");
  });
});
