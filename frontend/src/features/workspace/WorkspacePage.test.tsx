import { Route, Router } from "@solidjs/router";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspacePage } from "./WorkspacePage";

const matchMedia = (query: string) => ({
  matches: query === "(min-width: 1280px)",
  media: query,
  onchange: null,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  addListener: () => undefined,
  removeListener: () => undefined,
  dispatchEvent: () => false,
});
Object.defineProperty(window, "matchMedia", { writable: true, value: matchMedia });
Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
  writable: true,
  value: () => undefined,
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("WorkspacePage", () => {
  it("switches workspace and opens the session creation menu", async () => {
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    fireEvent.change(screen.getByLabelText("工作区"), { target: { value: "workspace-2" } });
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "图的最短路径复习" })).toBeTruthy(),
    );
    const trigger = screen.getByRole("button", { name: "新建会话" });
    expect(trigger.querySelector("svg")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "生成测验" })).toBeNull();
  });

  it("sends a chat turn and activates matching evidence", async () => {
    vi.useFakeTimers();
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    fireEvent.input(screen.getByRole("textbox", { name: "消息内容" }), {
      target: { value: "解释检索编排" },
    });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    vi.advanceTimersByTime(500);
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: /打开引用/ }).length).toBeGreaterThan(3),
    );
    fireEvent.click(screen.getByRole("button", { name: "打开引用 2：混合检索排序实验.pdf" }));
    const highlighted = screen
      .getAllByText(/L44-L78：关键词召回/)
      .find((element) => element.classList.contains("workspace-highlight"));
    expect(highlighted).toBeTruthy();
  });

  it("在文件面板显示上传入口", () => {
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    const upload = screen.getByRole("button", { name: "上传" });
    const references = screen.getAllByRole("button", { name: "已引用" });
    expect(upload.classList.contains("workspace-upload-button")).toBe(true);
    expect(
      references.some((reference) => reference.classList.contains("workspace-reference-toggle")),
    ).toBe(true);
    fireEvent.click(upload);
    expect(screen.getByText("选择文件或拖拽到此处")).toBeTruthy();
    expect(document.querySelector('input[type="file"]')).toBeTruthy();
  });

  it("provides hover targets for sending and session management", async () => {
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    const send = screen.getByRole("button", { name: "发送" }) as HTMLButtonElement;
    expect(send.classList).toContain("workspace-send-button");
    expect(send.disabled).toBe(true);
    const sessionsTab = screen.getByRole("tab", { name: "会话" });
    fireEvent.pointerDown(sessionsTab);
    fireEvent.click(sessionsTab);
    await waitFor(() => expect(document.querySelector(".workspace-session-rename")).toBeTruthy());
    expect(document.querySelector(".workspace-session-rename")).toBeTruthy();
    expect(document.querySelector(".workspace-session-delete")).toBeTruthy();
  });
});
