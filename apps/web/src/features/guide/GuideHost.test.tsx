import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { guideFixture } from "./fixtures";
import { GuideHost } from "./GuideHost";

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", (media: string) => ({
    media,
    matches: media === "(prefers-reduced-motion: reduce)",
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mount() {
  const action = vi.fn();
  render(() => (
    <main class="workspace-page">
      <GuideHost />
      <section data-workspace-panel="conversation">
        <textarea aria-label="真实草稿" value="保留这份草稿" />
        <button type="button" onClick={action}>
          真实发送
        </button>
      </section>
      <aside data-workspace-panel="right">真实卡片</aside>
    </main>
  ));
  return action;
}

it("plays only through the bubble, keeps live DOM and never requests or selects real text", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const selection = vi.spyOn(window, "getSelection");
  const action = mount();
  const liveDraft = screen.getByRole("textbox", { name: "真实草稿" });
  fireEvent.input(liveDraft, { target: { value: "保留这份草稿" } });
  const url = window.location.href;
  fireEvent.click(screen.getByRole("button", { name: "使用指引" }));
  const introduction = await screen.findByRole("dialog", { name: "欢迎进入教程模式" });
  expect(screen.getAllByText(/这是示例演示/)).toHaveLength(1);
  expect(introduction.querySelector("[data-control-pill]")?.textContent).toBe("开始");
  fireEvent.click(screen.getByRole("button", { name: "开始" }));
  await screen.findByRole("dialog", { name: "输入你的问题" });
  expect(screen.getByText("1 / 6")).toBeTruthy();
  expect(document.querySelector<HTMLTextAreaElement>(".guide-composer textarea")?.value).toBe(
    guideFixture.question,
  );
  for (const [index, title] of ["发送并等待回答", "核对引用原文", "划词创建卡片"].entries()) {
    expect(screen.queryByRole("button", { name: "完成" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    await screen.findByRole("dialog", { name: title });
    expect(screen.getByText(`${index + 2} / 6`)).toBeTruthy();
  }
  expect(document.querySelector(".guide-scene .workspace-board-card")?.textContent).toContain(
    guideFixture.selection,
  );
  expect(screen.queryByText(/这是示例演示/)).toBeNull();
  expect(screen.queryByRole("button", { name: "完成" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "下一步" }));
  await screen.findByRole("dialog", { name: "编辑已有卡片" });
  expect(screen.getByText("5 / 6")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "完成" })).toBeNull();
  expect(document.querySelector(".guide-scene .workspace-board-card")?.textContent).toContain(
    guideFixture.editedCard,
  );
  fireEvent.click(screen.getByRole("button", { name: "下一步" }));
  await screen.findByRole("dialog", { name: "从卡片回到来源消息" });
  expect(screen.getByText("6 / 6")).toBeTruthy();
  expect(document.querySelectorAll(".guide-followups .workspace-user-bubble")).toHaveLength(
    guideFixture.followups.length,
  );
  expect(document.querySelector('[data-source-highlighted="true"]')?.textContent).toContain(
    guideFixture.answer,
  );
  fireEvent.click(screen.getByRole("button", { name: "上一步" }));
  await screen.findByRole("dialog", { name: "编辑已有卡片" });
  expect(document.querySelector(".guide-followups")).toBeNull();
  expect(document.querySelector('[data-source-highlighted="true"]')).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "下一步" }));
  expect(screen.queryByRole("button", { name: "下一步" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "完成" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("textbox", { name: "真实草稿" })).toBe(liveDraft);
  expect(liveDraft).toHaveProperty("value", "保留这份草稿");
  expect(action).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(selection).not.toHaveBeenCalled();
  expect(window.location.href).toBe(url);
});

it("wires pause and resume controls and allows exiting while paused", async () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  mount();
  fireEvent.click(screen.getByRole("button", { name: "使用指引" }));
  await screen.findByRole("dialog", { name: "欢迎进入教程模式" });
  fireEvent.click(screen.getByRole("button", { name: "开始" }));
  const primary = screen.getByRole("button", { name: "演示中…" });
  expect(primary.getAttribute("aria-disabled")).toBe("true");
  expect(primary).toHaveProperty("disabled", false);
  fireEvent.click(primary);
  expect(screen.getByText("1 / 6")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "暂停演示" }));
  expect(screen.getByRole("button", { name: "已暂停" }).getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "继续演示" }));
  expect(screen.getByRole("button", { name: "演示中…" }).getAttribute("aria-disabled")).toBe(
    "true",
  );
  fireEvent.click(screen.getByRole("button", { name: "暂停演示" }));
  fireEvent.click(screen.getByRole("button", { name: "退出指引" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("ignores the completion action while the final step is playing", async () => {
  let reducedMotion = true;
  vi.stubGlobal("matchMedia", () => ({
    matches: reducedMotion,
    addEventListener() {},
    removeEventListener() {},
  }));
  mount();
  fireEvent.click(screen.getByRole("button", { name: "使用指引" }));
  await screen.findByRole("dialog", { name: "欢迎进入教程模式" });
  fireEvent.click(screen.getByRole("button", { name: "开始" }));
  for (let index = 0; index < 4; index++) {
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
  }
  reducedMotion = false;
  fireEvent.click(screen.getByRole("button", { name: "下一步" }));
  fireEvent.click(screen.getByRole("button", { name: "演示中…" }));
  expect(screen.getByRole("dialog", { name: "从卡片回到来源消息" })).toBeTruthy();
  expect(screen.getByText("6 / 6")).toBeTruthy();
});

it("returns from editing to the original card and from input to the introduction", async () => {
  mount();
  fireEvent.click(screen.getByRole("button", { name: "使用指引" }));
  await screen.findByRole("dialog", { name: "欢迎进入教程模式" });
  expect(screen.queryByRole("button", { name: "上一步" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "开始" }));
  for (let index = 0; index < 4; index++) {
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
  }
  fireEvent.click(screen.getByRole("button", { name: "上一步" }));
  await screen.findByRole("dialog", { name: "划词创建卡片" });
  expect(document.querySelector(".guide-scene .workspace-board-card")?.textContent).toContain(
    guideFixture.selection,
  );
  expect(document.querySelector(".guide-scene .workspace-board-card")?.textContent).not.toContain(
    guideFixture.editedCard,
  );
  for (let index = 0; index < 4; index++) {
    fireEvent.click(screen.getByRole("button", { name: "上一步" }));
  }
  await screen.findByRole("dialog", { name: "欢迎进入教程模式" });
  expect(document.querySelector(".guide-scene")).toBeNull();
});

it.each([0, 5])("can close at step %i and reopen from the introduction", async (step) => {
  mount();
  const trigger = screen.getByRole("button", { name: "使用指引" });
  fireEvent.click(trigger);
  await screen.findByRole("dialog", { name: "欢迎进入教程模式" });
  for (let index = 0; index < step; index++) {
    fireEvent.click(screen.getByRole("button", { name: index === 0 ? "开始" : "下一步" }));
  }
  const exit = screen.getByRole("button", { name: "退出指引" });
  expect(exit).toHaveProperty("disabled", false);
  fireEvent.click(exit);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(trigger);
  await screen.findByRole("dialog", { name: "欢迎进入教程模式" });
  expect(document.querySelector(".guide-scene")).toBeNull();
});
