import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";
import { RichMessage } from "./rich-message";

afterEach(cleanup);

describe("RichMessage", () => {
  it("keeps its parts inside one inline root when the parent is a flex container", () => {
    const { container } = render(() => (
      <div style={{ display: "flex", gap: "10px" }}>
        <RichMessage message="点击<control>开始</control>后继续。" />
      </div>
    ));

    const flex = container.firstElementChild as HTMLElement;
    // A bare fragment would hand the text runs and the pill to the flex
    // container as separate items, wrapping the sentence apart.
    expect(flex.childElementCount).toBe(1);
    expect([...flex.childNodes].some((node) => node.nodeType === Node.TEXT_NODE)).toBe(false);
    expect(flex.textContent).toBe("点击开始后继续。");
    expect(screen.getByText("开始", { selector: "[data-control-pill]" })).toBeTruthy();
  });
});
