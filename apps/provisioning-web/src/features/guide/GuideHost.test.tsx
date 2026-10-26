import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { guideCourse } from "./fixtures";
import { GuideHost } from "./GuideHost";
import type { GuideContext } from "./topics";

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mount(
  context: GuideContext = { kind: "course", course: { ...guideCourse, name: "真实课程" } },
) {
  const action = vi.fn();
  render(() => (
    <main>
      <GuideHost context={context} />
      <textarea aria-label="真实备注" value="保留真实备注" />
      <button type="button" onClick={action}>
        真实课程操作
      </button>
    </main>
  ));
  return action;
}

it("shows help before playback and keeps the real course, draft and URL unchanged", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const action = mount();
  const draft = screen.getByRole("textbox", { name: "真实备注" });
  fireEvent.input(draft, { target: { value: "保留真实备注" } });
  const url = window.location.href;
  const trigger = screen.getByRole("button", { name: /真实课程.*操作说明/ });
  fireEvent.click(trigger);
  const help = await screen.findByRole("dialog", { name: "授权课程说明" });
  expect(help.querySelector("[data-control-pill]")?.textContent).toBe("授权课程");
  expect(document.querySelector('section[aria-label="示例课程场景"]')).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "查看示例" }));
  await screen.findByRole("dialog", { name: "授权一门课程" });
  expect(document.querySelector('section[aria-label="示例课程场景"]')?.hasAttribute("inert")).toBe(
    true,
  );
  expect(screen.queryByText("下一步")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "重新播放" }));
  await screen.findByRole("dialog", { name: "授权一门课程" });
  fireEvent.click(screen.getByRole("button", { name: "返回说明" }));
  await screen.findByRole("dialog", { name: "授权课程说明" });
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "查看示例" })),
  );
  expect(document.querySelector('section[aria-label="示例课程场景"]')).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "关闭说明" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("textbox", { name: "真实备注" })).toBe(draft);
  expect(draft).toHaveProperty("value", "保留真实备注");
  expect(action).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(window.location.href).toBe(url);
});

it("opens recovery directly and chooses revocation examples without a preceding walkthrough", async () => {
  mount({ kind: "course", course: { ...guideCourse, provisioningStatus: "reauthorize" } });
  fireEvent.click(screen.getByRole("button", { name: /操作说明/ }));
  await screen.findByRole("dialog", { name: "连接与课程恢复" });
  fireEvent.click(screen.getByRole("button", { name: "查看示例" }));
  await screen.findByRole("dialog", { name: "重新连接并恢复课程" });
  fireEvent.click(screen.getByRole("button", { name: "返回说明" }));
  fireEvent.click(screen.getByRole("button", { name: "其他说明" }));
  fireEvent.click(screen.getByRole("button", { name: "撤销后的权限与空间" }));
  await screen.findByRole("dialog", { name: "撤销后的权限与空间" });
  fireEvent.click(screen.getByRole("button", { name: "最后一位教师撤销授权示例" }));
  await screen.findByRole("dialog", { name: "最后一位教师撤销授权" });
  expect(screen.getByText(/空间与内容已删除，本课程学生失去空间访问/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "返回说明" }));
  await screen.findByRole("dialog", { name: "撤销后的权限与空间" });
});

it("offers first-connection help without a course, and connecting an example grants no consent", async () => {
  mount({ kind: "connection", status: "none" });
  fireEvent.click(screen.getByRole("button", { name: "Canvas 连接说明" }));
  await screen.findByRole("dialog", { name: "首次连接 Canvas" });
  fireEvent.click(screen.getByRole("button", { name: "查看示例" }));
  await screen.findByRole("button", { name: "重新播放" });
  expect(screen.queryByText("已授权")).toBeNull();
});

it("does not offer a repair demonstration for creation failure", async () => {
  mount({ kind: "course", course: { ...guideCourse, provisioningStatus: "error" } });
  fireEvent.click(screen.getByRole("button", { name: /操作说明/ }));
  await screen.findByRole("dialog", { name: "课程空间创建失败" });
  expect(screen.queryByRole("button", { name: "查看示例" })).toBeNull();
  expect(screen.getByText(/可更新 Canvas 连接后重试/)).toBeTruthy();
});

it("explains all five status labels without starting an example", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  mount({ kind: "statuses" });
  fireEvent.click(screen.getByRole("button", { name: "课程状态说明" }));
  const dialog = await screen.findByRole("dialog", { name: "课程状态说明" });
  for (const label of ["我的授权", "课程空间", "内容同步", "成员同步", "同步控制"]) {
    expect(within(dialog).getByText(label, { exact: true })).toBeTruthy();
  }
  expect(within(dialog).queryByRole("button", { name: "查看示例" })).toBeNull();
  expect(within(dialog).queryByText("建议下一步：")).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it("cancels playback when returning to help and starts a fresh session on reentry", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  mount();
  const trigger = screen.getByRole("button", { name: /操作说明/ });
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("button", { name: "查看示例" }));
  const primary = screen.getByRole("button", { name: "演示中…" });
  expect(primary.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(primary);
  fireEvent.click(screen.getByRole("button", { name: "暂停演示" }));
  expect(screen.getByRole("button", { name: "已暂停" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "返回说明" }));
  await screen.findByRole("dialog", { name: "授权课程说明" });
  fireEvent.click(screen.getByRole("button", { name: "关闭说明" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(trigger);
  await screen.findByRole("dialog", { name: "授权课程说明" });
  expect(document.querySelector('section[aria-label="示例课程场景"]')).toBeNull();
});
