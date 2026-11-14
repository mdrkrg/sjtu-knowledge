import { Route, Router } from "@solidjs/router";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BoardPanel } from "./components/BoardPanel";
import { WorkspacePage } from "./WorkspacePage";
import type { WorkspaceController } from "./workspaceControllerTypes";

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }),
});
Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
  configurable: true,
  value: () => undefined,
});
Object.defineProperty(HTMLElement.prototype, "scrollTo", {
  configurable: true,
  value: () => undefined,
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const bootstrap = {
  user: {
    id: "u",
    username: "alice",
    email: "alice@example.com",
    avatar: "",
    canAccessAllWorkspaces: true,
    isSystemAdmin: true,
  },
  activeWorkspaceId: "1",
  workspaces: [
    {
      id: "1",
      name: "Alpha",
      description: "资料",
      status: "active",
      role: "owner",
      business: "教学",
      storageQuota: 1024,
      storageUsed: 1,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-02T00:00:00Z",
    },
    {
      id: "2",
      name: "Beta",
      description: "",
      status: "active",
      role: "viewer",
      business: "",
      storageQuota: 2048,
      storageUsed: 2,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-02T00:00:00Z",
    },
  ],
  tenantRequired: false,
  canCreateWorkspace: true,
  authMethod: "password",
};
const json = (data: unknown) =>
  new Response(JSON.stringify({ success: true, data }), {
    headers: { "Content-Type": "application/json" },
  });
const catalog = (id: string) => ({
  knowledgeBases: [{ id: `kb-${id}`, name: `KB ${id}` }],
  files: [
    {
      id: `doc-${id}`,
      name: `Document ${id}`,
      fileType: "Markdown",
      sizeBytes: 1,
      knowledgeBaseId: `kb-${id}`,
      parseStatus: "completed",
      enableStatus: "enabled",
      filePath: id,
      errorMessage: "",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      processedAt: "2026-01-01T00:00:00Z",
    },
  ],
});
function mockFetch(directory: typeof bootstrap = bootstrap) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(String(input), init);
    const url = new URL(request.url, "http://localhost");
    if (url.pathname === "/api/workspaces") return json(directory);
    if (url.pathname === "/api/config/datasource")
      return json({ configured: true, url: "https://weknora.example/datasources" });

    if (url.pathname === "/api/workspaces/switch") {
      const body = JSON.parse(await request.clone().text()) as { workspace_id: number };
      return json(
        directory.workspaces.find((workspace) => workspace.id === String(body.workspace_id)),
      );
    }
    if (url.pathname === "/api/documents")
      return json(catalog(url.searchParams.get("workspace_id") ?? ""));
    if (url.pathname === "/api/sessions" && request.method === "GET")
      return json({ items: [], next_cursor: null });
    if (url.pathname === "/api/sessions/bootstrap" && request.method === "PUT") {
      const body = JSON.parse(await request.clone().text()) as { workspace_id: string };
      return json({
        session: {
          id: `blank-${body.workspace_id}`,
          workspace_id: body.workspace_id,
          title: "新对话",
          workflow_id: "blank",
          message_count: 0,
          active_turn: null,
          messages: { items: [], next_cursor: null },
          created_at: "",
          updated_at: "",
        },
        created: true,
      });
    }
    if (url.pathname.includes("/cards")) return json([]);
    throw new Error(`Unexpected ${url}`);
  });
}
function workspaceSwitcher(): HTMLElement {
  return screen.getByRole("combobox", { name: "知识空间" });
}

async function chooseWorkspace(name: string): Promise<void> {
  fireEvent.click(workspaceSwitcher());
  const option = await screen.findByRole("option", { name: new RegExp(name) });
  fireEvent.pointerDown(option);
  fireEvent.click(option);
}

const sourceSessionId = "00000000-0000-4000-8000-000000000001";
const userMessageId = "00000000-0000-4000-8000-000000000002";
const assistantMessageId = "00000000-0000-4000-8000-000000000003";
const cardId = "00000000-0000-4000-8000-000000000004";

const sourceMessage = (id: string, sequence: number, role: "user" | "assistant", text: string) => ({
  id,
  sequence,
  role,
  parts: [{ type: "text" as const, text }],
  references: [],
  citation_status: "complete" as const,
  created_at: "2026-01-01T00:00:00Z",
  turn_id: null,
  turn_status: null,
});

function knowledgeCardFetch(options: {
  cards?: object[];
  messages?: ReturnType<typeof sourceMessage>[];
  onCreate?: (body: Record<string, unknown>) => void;
  role?: "owner" | "viewer";
  sourceSession?: object;
  targetMessageId?: string;
}) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(String(input), init);
    const url = new URL(request.url, "http://localhost");
    if (url.pathname === "/api/workspaces")
      return json({
        ...bootstrap,
        workspaces: [{ ...bootstrap.workspaces[0], role: options.role ?? "owner" }],
      });
    if (url.pathname === "/api/documents") return json(catalog("1"));
    if (url.pathname === "/api/sessions" && request.method === "GET")
      return json({
        items: [
          {
            id: sourceSessionId,
            workspace_id: "1",
            title: "Source session",
            workflow_id: "blank",
            message_count: options.messages?.length ?? 2,
            active_turn: null,
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
          },
        ],
        next_cursor: null,
      });
    if (url.pathname === `/api/sessions/${sourceSessionId}`)
      return json({
        id: sourceSessionId,
        workspace_id: "1",
        title: "Source session",
        workflow_id: "blank",
        message_count: options.messages?.length ?? 2,
        active_turn: null,
        messages: {
          items: options.messages ?? [
            sourceMessage(userMessageId, 1, "user", "User source"),
            sourceMessage(assistantMessageId, 2, "assistant", "Assistant source"),
          ],
          next_cursor: null,
        },
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      });
    if (url.pathname === `/api/workspaces/1/cards/${cardId}/source`)
      return json({
        session: options.sourceSession ?? {
          id: sourceSessionId,
          workspace_id: "1",
          title: "Source session",
          workflow_id: "blank",
          message_count: 2,
          active_turn: null,
          messages: {
            items: [sourceMessage(assistantMessageId, 2, "assistant", "Assistant source")],
            next_cursor: "2",
          },
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
        target_message_id: options.targetMessageId ?? assistantMessageId,
      });
    if (url.pathname === "/api/workspaces/1/cards" && request.method === "GET")
      return json(options.cards ?? []);
    if (url.pathname === "/api/workspaces/1/cards" && request.method === "POST") {
      const body = (await request.json()) as Record<string, unknown>;
      options.onCreate?.(body);
      return json({
        id: cardId,
        workspace_id: "1",
        content: body.content,
        position: 0,
        source_session_id: body.source_session_id,
        source_message_id: body.source_message_id,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      });
    }
    throw new Error(`Unexpected ${request.method} ${url.pathname}`);
  });
}

function selectRange(start: Node, end: Node, text: string): void {
  const fragment = document.createDocumentFragment();
  fragment.append(document.createTextNode(text));
  const range = {
    startContainer: start,
    endContainer: end,
    cloneContents: () => fragment.cloneNode(true),
    getBoundingClientRect: () => ({ right: 80, bottom: 80 }),
  } as unknown as Range;
  vi.spyOn(window, "getSelection").mockReturnValue({
    isCollapsed: false,
    rangeCount: 1,
    anchorNode: start,
    getRangeAt: () => range,
  } as unknown as Selection);
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
}

function selectMultipleRanges(node: Node): void {
  const fragment = document.createDocumentFragment();
  fragment.append(document.createTextNode("User source"));
  const range = {
    startContainer: node,
    endContainer: node,
    cloneContents: () => fragment.cloneNode(true),
    getBoundingClientRect: () => ({ right: 80, bottom: 80 }),
  } as unknown as Range;
  vi.spyOn(window, "getSelection").mockReturnValue({
    isCollapsed: false,
    rangeCount: 2,
    anchorNode: node,
    getRangeAt: () => range,
  } as unknown as Selection);
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
}

function selectRangeByKeyboard(node: Node, text: string): void {
  const fragment = document.createDocumentFragment();
  fragment.append(document.createTextNode(text));
  const range = {
    startContainer: node,
    endContainer: node,
    cloneContents: () => fragment.cloneNode(true),
    getBoundingClientRect: () => ({ right: 80, bottom: 80 }),
  } as unknown as Range;
  vi.spyOn(window, "getSelection").mockReturnValue({
    isCollapsed: false,
    rangeCount: 1,
    anchorNode: node,
    getRangeAt: () => range,
  } as unknown as Selection);
  window.dispatchEvent(new Event("selectionchange"));
}

function selectBlockRange(start: Node, end: Node): void {
  const fragment = document.createDocumentFragment();
  const first = document.createElement("p");
  const second = document.createElement("p");
  first.textContent = "Alpha";
  second.textContent = "Beta";
  fragment.append(first, second);
  const range = {
    startContainer: start,
    endContainer: end,
    cloneContents: () => fragment.cloneNode(true),
    getBoundingClientRect: () => ({ right: 80, bottom: 80 }),
  } as unknown as Range;
  vi.spyOn(window, "getSelection").mockReturnValue({
    isCollapsed: false,
    rangeCount: 1,
    anchorNode: start,
    getRangeAt: () => range,
  } as unknown as Selection);
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
}

function selectTableRange(start: Node, end: Node): void {
  const fragment = document.createDocumentFragment();
  const row = document.createElement("tr");
  const first = document.createElement("td");
  const second = document.createElement("td");
  first.textContent = "Cell one";
  second.textContent = "Cell two";
  row.append(first, second);
  fragment.append(row);
  const range = {
    startContainer: start,
    endContainer: end,
    cloneContents: () => fragment.cloneNode(true),
    getBoundingClientRect: () => ({ right: 80, bottom: 80 }),
  } as unknown as Range;
  vi.spyOn(window, "getSelection").mockReturnValue({
    isCollapsed: false,
    rangeCount: 1,
    anchorNode: start,
    getRangeAt: () => range,
  } as unknown as Selection);
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
}

function boardController(
  role: "owner" | "viewer" = "owner",
  sourceStatus: "idle" | "unavailable" = "idle",
) {
  const workspace = {
    id: "1",
    role,
    cards: [
      {
        id: cardId,
        workspaceId: "1",
        content: "Card source",
        position: 0,
        sourceSessionId: sourceStatus === "idle" ? sourceSessionId : null,
        sourceMessageId: sourceStatus === "idle" ? assistantMessageId : null,
        sourceStatus,
      },
    ],
    cardStatus: "idle" as const,
    cardError: null,
  };
  return {
    workspace,
    controller: {
      activeWorkspace: () => workspace,
      canWriteWorkspace: () => role === "owner",
      reorderCards: vi.fn(async () => true),
      updateCard: vi.fn(async () => true),
      deleteCard: vi.fn(async () => true),
      openCardSource: vi.fn(async () => assistantMessageId),
      loadCards: vi.fn(async () => true),
    } as unknown as WorkspaceController,
  };
}

describe("WorkspacePage", () => {
  it("renders account capabilities and SDK workspace metadata", async () => {
    vi.stubGlobal("fetch", mockFetch());
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    await screen.findByText("alice@example.com");
    expect(screen.getByRole("button", { name: "同步 Canvas" })).toBeTruthy();
    expect(workspaceSwitcher().textContent).toContain("Alpha");
    expect(workspaceSwitcher().textContent).toContain("所有者");
  });
  it("opens configuration safely and reports a Canvas synchronization summary", async () => {
    const fetchMock = mockFetch();
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(request.url, "http://localhost");
      if (url.pathname === "/api/config/datasource")
        return json({ configured: true, url: "https://weknora.example/datasources" });
      if (url.pathname === "/api/workspaces/1/canvas-sync")
        return json({
          started: 2,
          alreadyRunning: 1,
          inactive: 1,
          triggerFailed: 0,
          scanFailed: 0,
        });
      return mockFetch()(input, init);
    });
    vi.stubGlobal("fetch", fetchMock);
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    await screen.findByText("alice@example.com");

    fireEvent.click(screen.getByRole("button", { name: "同步 Canvas" }));
    await waitFor(() =>
      expect(
        screen.getByRole("menuitem", { name: "配置数据源" }).hasAttribute("data-disabled"),
      ).toBe(false),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "配置数据源" }));
    expect(open).toHaveBeenCalledWith(
      "https://weknora.example/datasources",
      "_blank",
      "noopener,noreferrer",
    );

    fireEvent.click(screen.getByRole("button", { name: "同步 Canvas" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "立即同步" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain(
        "已启动 2 项、1 项正在同步、1 项非活动",
      ),
    );
  });

  it("hides Canvas synchronization from viewers after switching Workspace", async () => {
    vi.stubGlobal("fetch", mockFetch());
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    await screen.findByText("alice@example.com");

    fireEvent.click(screen.getByRole("combobox", { name: "知识空间" }));
    const betaOptions = await screen.findAllByText("Beta");
    expect(betaOptions).toHaveLength(2);
    fireEvent.click(betaOptions[1] as HTMLElement);

    await waitFor(() => expect(screen.queryByRole("button", { name: "同步 Canvas" })).toBeNull());
  });

  it("shows only the current Workspace identity for LTI sessions", async () => {
    vi.stubGlobal("fetch", mockFetch({ ...bootstrap, authMethod: "lti" }));
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    await waitFor(() =>
      expect(document.querySelector(".workspace-switcher-region")?.textContent).toContain("Alpha"),
    );
    expect(document.querySelector(".workspace-switcher-region")?.textContent).toContain("所有者");
    expect(screen.queryByRole("button", { name: "同步 Canvas" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "知识空间" })).toBeNull();
    expect(screen.queryByRole("button", { name: "打开知识空间管理" })).toBeNull();

    await waitFor(() =>
      expect(document.querySelector(".workspace-account-static")?.textContent).toContain("alice"),
    );
    expect(screen.queryByRole("button", { name: "账户：alice" })).toBeNull();
    expect(screen.queryByRole("menuitem")).toBeNull();
    expect(screen.queryByText("alice@example.com")).toBeNull();
    expect(screen.queryByText("退出登录")).toBeNull();
  });

  it("keeps Canvas synchronization for OAuth sessions", async () => {
    vi.stubGlobal("fetch", mockFetch({ ...bootstrap, authMethod: "oauth" }));
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    await screen.findByText("alice@example.com");

    expect(screen.getByRole("button", { name: "同步 Canvas" })).toBeTruthy();
    expect(workspaceSwitcher()).toBeTruthy();
    expect(screen.getByRole("button", { name: "打开知识空间管理" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "账户：alice" }));
    await waitFor(() => expect(screen.getByText("退出登录")).toBeTruthy());
    expect(document.querySelector(".workspace-account-identity")?.textContent).toContain(
      "alice@example.com",
    );
  });

  it("keeps files and sessions in separate tabs with knowledge-base folders", async () => {
    const fetchMock = mockFetch();
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(request.url, "http://localhost");
      if (url.pathname === "/api/workspaces") return json(bootstrap);
      if (url.pathname === "/api/documents")
        return json({
          knowledgeBases: [
            { id: "alpha", name: "KB Alpha" },
            { id: "beta", name: "KB Beta" },
          ],
          files: [
            {
              id: "alpha-file",
              name: "Alpha notes",
              fileType: "Markdown",
              sizeBytes: 1,
              knowledgeBaseId: "alpha",
              parseStatus: "completed",
              enableStatus: "enabled",
              filePath: "",
              errorMessage: "",
              createdAt: "2026-01-01T00:00:00Z",
              updatedAt: "2026-01-01T00:00:00Z",
              processedAt: "2026-01-01T00:00:00Z",
            },
            {
              id: "beta-file",
              name: "Beta notes",
              fileType: "PDF",
              sizeBytes: 1,
              knowledgeBaseId: "beta",
              parseStatus: "completed",
              enableStatus: "enabled",
              filePath: "",
              errorMessage: "",
              createdAt: "2026-01-01T00:00:00Z",
              updatedAt: "2026-01-01T00:00:00Z",
              processedAt: "2026-01-01T00:00:00Z",
            },
          ],
        });
      if (url.pathname === "/api/sessions")
        return json({
          items: [
            {
              id: "session",
              workspace_id: "1",
              title: "Session one",
              workflow_id: "blank",
              message_count: 0,
              active_turn: null,
              created_at: "",
              updated_at: "",
            },
          ],
          next_cursor: null,
        });
      if (url.pathname === "/api/sessions/session")
        return json({
          id: "session",
          workspace_id: "1",
          title: "Session one",
          workflow_id: "blank",
          message_count: 0,
          active_turn: null,
          messages: { items: [], next_cursor: null },
          created_at: "",
          updated_at: "",
        });
      if (url.pathname.includes("/cards")) return json([]);
      throw new Error(`Unexpected ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    await screen.findByText("KB Alpha");
    expect(screen.getByRole("tab", { name: "文件" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "会话" })).toBeTruthy();
    expect(screen.queryByText("Session one")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /KB Alpha/ }));
    await screen.findByText("Alpha notes");
    expect(screen.queryByText("Beta notes")).toBeNull();
    fireEvent.input(screen.getByLabelText("搜索文件"), { target: { value: "Beta" } });
    await screen.findByText("Beta notes");
    fireEvent.click(screen.getByRole("tab", { name: "会话" }));
    await screen.findAllByText("Session one");
    expect(screen.queryByText("Alpha notes")).toBeNull();
    expect(screen.getByRole("button", { name: "新建会话" })).toBeTruthy();
    expect(screen.queryByText("生成测验")).toBeNull();
    expect(screen.queryByText("重点速览")).toBeNull();
    expect(screen.queryByText("速通计划")).toBeNull();
  });
  it("selects every persisted file for retrieval by default and toggles files independently", async () => {
    const fetchMock = mockFetch();
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(request.url, "http://localhost");
      if (url.pathname === "/api/documents")
        return json({
          knowledgeBases: [{ id: "kb-1", name: "KB 1" }],
          files: [
            { ...catalog("1").files[0], id: "ready", name: "Ready file" },
            {
              ...catalog("1").files[0],
              id: "processing",
              name: "Processing file",
              parseStatus: "processing",
            },
          ],
        });
      return mockFetch()(input, init);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    await screen.findByText("KB 1");
    fireEvent.click(screen.getByRole("button", { name: /KB 1/ }));

    const ready = screen.getByRole("checkbox", { name: "检索 Ready file" });
    const processing = screen.getByRole("checkbox", { name: "检索 Processing file" });
    expect(ready).toHaveProperty("checked", true);
    expect(processing).toHaveProperty("checked", true);
    expect(screen.getByText("当前不可检索")).toBeTruthy();

    fireEvent.click(ready);
    expect(ready).toHaveProperty("checked", false);
    expect(processing).toHaveProperty("checked", true);
    fireEvent.click(screen.getByRole("button", { name: "预览 Ready file" }));
    expect(ready).toHaveProperty("checked", false);
  });
  it("selects only visible persisted files across knowledge bases", async () => {
    const fallbackFetch = mockFetch();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(request.url, "http://localhost");
      if (url.pathname === "/api/documents")
        return json({
          knowledgeBases: [
            { id: "kb-1", name: "KB 1" },
            { id: "kb-2", name: "KB 2" },
          ],
          files: [
            { ...catalog("1").files[0], id: "alpha", name: "Alpha ready" },
            {
              ...catalog("1").files[0],
              id: "beta",
              name: "Beta processing",
              knowledgeBaseId: "kb-2",
              parseStatus: "processing",
            },
          ],
        });
      return fallbackFetch(input, init);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    await screen.findByText("KB 1");

    expect(screen.getByRole("button", { name: "取消全选文件" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "取消全选文件" }));
    fireEvent.click(screen.getByRole("button", { name: /KB 1/ }));
    fireEvent.click(screen.getByRole("button", { name: /KB 2/ }));
    const alpha = screen.getByRole("checkbox", { name: "检索 Alpha ready" });
    const beta = screen.getByRole("checkbox", { name: "检索 Beta processing" });
    expect(alpha).toHaveProperty("checked", false);
    expect(beta).toHaveProperty("checked", true);

    fireEvent.input(screen.getByLabelText("搜索文件"), { target: { value: "Alpha" } });
    fireEvent.click(screen.getByRole("button", { name: "全选文件" }));
    expect(screen.getByRole("checkbox", { name: "检索 Alpha ready" })).toHaveProperty(
      "checked",
      true,
    );
    fireEvent.input(screen.getByLabelText("搜索文件"), { target: { value: "" } });
    expect(screen.getByRole("checkbox", { name: "检索 Beta processing" })).toHaveProperty(
      "checked",
      true,
    );

    fireEvent.click(screen.getByRole("button", { name: "取消全选文件" }));
    expect(screen.getByRole("checkbox", { name: "检索 Alpha ready" })).toHaveProperty(
      "checked",
      false,
    );
    expect(screen.getByRole("checkbox", { name: "检索 Beta processing" })).toHaveProperty(
      "checked",
      true,
    );
    expect(screen.getByText("当前不可检索")).toBeTruthy();

    fireEvent.input(screen.getByLabelText("搜索文件"), { target: { value: "missing" } });
    expect(screen.getByRole("button", { name: "全选文件" })).toHaveProperty("disabled", true);
  });

  it("requires confirmation before deleting a persisted file", async () => {
    const fetchMock = mockFetch();
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(request.url, "http://localhost");
      if (
        url.pathname === "/api/knowledge-bases/kb-1/documents/doc-1" &&
        request.method === "DELETE"
      )
        return new Response(null, { status: 204 });
      return mockFetch()(input, init);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    await screen.findByText("KB 1");
    fireEvent.click(screen.getByRole("button", { name: /KB 1/ }));
    await screen.findByText("Document 1");
    fireEvent.click(screen.getByRole("button", { name: "删除 Document 1" }));

    expect(await screen.findByRole("button", { name: "取消" })).toBeTruthy();
    expect(
      screen.getByText("删除“Document 1”及其索引后，该文件将不再参与检索。此操作无法撤销。"),
    ).toBeTruthy();
    expect(screen.getByText("删除文件")).toBeTruthy();
    expect(
      fetchMock.mock.calls.some(([input]) => input instanceof Request && input.method === "DELETE"),
    ).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(screen.getByText("Document 1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "删除 Document 1" }));
    await screen.findByRole("button", { name: "确认" });
    fireEvent.click(screen.getByRole("button", { name: "确认" }));

    await waitFor(() => expect(screen.queryByText("Document 1")).toBeNull());
    expect(
      fetchMock.mock.calls.some(([input]) => input instanceof Request && input.method === "DELETE"),
    ).toBe(true);
  });
  it("places a multiple-file upload control beside writable knowledge bases only", async () => {
    vi.stubGlobal("fetch", mockFetch());
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    await screen.findByText("KB 1");
    expect(screen.getByLabelText("上传到 KB 1")).toHaveProperty("multiple", true);
    expect(screen.queryByLabelText("上传资料")).toBeNull();
    await chooseWorkspace("Beta");
    await screen.findByText("KB 2");
    expect(screen.queryByLabelText("上传到 KB 2")).toBeNull();
  });
  it("shows persisted catalog files with distinct visual parse stages", async () => {
    const fallbackFetch = mockFetch();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(request.url, "http://localhost");
      if (url.pathname === "/api/documents")
        return json({
          knowledgeBases: [{ id: "kb-1", name: "KB 1" }],
          files: [
            ["queued.txt", "pending", ""],
            ["parsing.txt", "processing", ""],
            ["finalizing.txt", "finalizing", ""],
            ["ready.txt", "completed", ""],
            ["broken.txt", "failed", "解析器无法读取文件"],
            ["cancelled.txt", "cancelled", ""],
          ].map(([name, parseStatus, errorMessage], index) => ({
            id: `persisted-${index}`,
            name,
            fileType: "Text",
            sizeBytes: 1,
            knowledgeBaseId: "kb-1",
            parseStatus,
            enableStatus: "enabled",
            filePath: name,
            errorMessage,
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
            processedAt: null,
            currentStage:
              parseStatus === "processing"
                ? "embedding"
                : parseStatus === "finalizing"
                  ? "upstream-stage"
                  : undefined,
            currentAttempt: parseStatus === "processing" ? 1 : undefined,
          })),
        });
      return fallbackFetch(input, init);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    await screen.findByText("KB 1");
    fireEvent.click(screen.getByRole("button", { name: /KB 1/ }));
    expect(screen.getByRole("img", { name: "排队等待解析" })).toBeTruthy();
    const processingIcon = screen.getByRole("img", { name: "索引中" });
    expect(processingIcon.closest(".workspace-row")?.classList).toContain(
      "workspace-upload-processing",
    );
    expect(processingIcon.querySelector("svg")?.classList).toContain(
      "workspace-upload-status-icon-active",
    );
    const statusBadge = screen.getByText("索引中");
    expect(statusBadge).toHaveProperty("title", "索引中 · 第 1 次 · 当前不可检索");
    expect(screen.queryByText("第 1 次")).toBeNull();
    const processingRow = processingIcon.closest(".workspace-row");
    expect(processingRow?.querySelectorAll(".workspace-file-lines")).toHaveLength(1);
    expect(processingRow?.querySelector(".workspace-file-name")?.classList).not.toContain(
      "workspace-upload-processing",
    );
    const processingButton = processingIcon.closest("button");
    if (!processingButton) throw new Error("Processing icon must be inside a file button");
    fireEvent.click(processingButton);
    expect(processingButton.classList).toContain("workspace-file-row-main-previewed");
    expect(screen.getByRole("img", { name: "解析收尾" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "解析完成" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "解析失败" })).toBeTruthy();
    expect(screen.getByText("解析器无法读取文件")).toBeTruthy();
    expect(screen.getByRole("img", { name: "已取消" })).toBeTruthy();
  });
  it("sorts persisted files newest first with stable catalog fallbacks", async () => {
    const fallbackFetch = mockFetch();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(request.url, "http://localhost");
      if (url.pathname === "/api/documents")
        return json({
          knowledgeBases: [{ id: "kb-1", name: "KB 1" }],
          files: [
            { ...catalog("1").files[0], id: "same-a", name: "Same A", createdAt: "2026-02-01" },
            { ...catalog("1").files[0], id: "old", name: "Old", createdAt: "2026-01-01" },
            { ...catalog("1").files[0], id: "same-b", name: "Same B", createdAt: "2026-02-01" },
            { ...catalog("1").files[0], id: "invalid-a", name: "Invalid A", createdAt: "bad" },
            { ...catalog("1").files[0], id: "invalid-b", name: "Invalid B", createdAt: "also-bad" },
          ],
        });
      return fallbackFetch(input, init);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    await screen.findByText("KB 1");
    fireEvent.click(screen.getByRole("button", { name: /KB 1/ }));

    const names = Array.from(
      document.querySelectorAll(".workspace-file-row .workspace-file-name"),
    ).map((element) => element.textContent);
    expect(names).toEqual(["Same A", "Same B", "Old", "Invalid A", "Invalid B"]);
  });

  it("shows per-file and aggregate synchronization warnings", async () => {
    const fallbackFetch = mockFetch();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(request.url, "http://localhost");
      if (url.pathname === "/api/documents")
        return json({
          knowledgeBases: [{ id: "kb-1", name: "KB 1" }],
          files: [
            {
              ...catalog("1").files[0],
              parseStatus: "processing",
              enableStatus: "disabled",
            },
          ],
        });
      if (url.pathname.endsWith("/status")) return new Response("offline", { status: 400 });
      return fallbackFetch(input, init);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    await screen.findByText("1 个文件状态暂无法同步");
    fireEvent.click(screen.getByRole("button", { name: /KB 1/ }));
    expect(screen.getByText("状态暂无法同步")).toBeTruthy();
  });

  it("replaces a completed upload stage with a selected persisted file", async () => {
    let documentLoads = 0;
    const fallbackFetch = mockFetch();
    const restored = {
      ...catalog("1").files[0],
      id: "restored",
      name: "restored.txt",
      knowledgeBaseId: "kb-1",
      createdAt: "2026-07-24T00:00:00Z",
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(request.url, "http://localhost");
      if (url.pathname === "/api/documents" && request.method === "GET") {
        documentLoads += 1;
        return json({
          knowledgeBases: [{ id: "kb-1", name: "KB 1" }],
          files: documentLoads === 1 ? [] : [restored],
        });
      }
      if (url.pathname === "/api/knowledge-bases/kb-1/documents" && request.method === "POST")
        return json({
          ...restored,
          knowledgeBaseId: "kb-1",
          parseStatus: "completed",
          enableStatus: "enabled",
          currentStage: "application",
        });
      return fallbackFetch(input, init);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    await screen.findByText("KB 1");

    fireEvent.change(screen.getByLabelText("上传到 KB 1"), {
      target: { files: [new File(["restored"], "restored.txt", { type: "text/plain" })] },
    });

    const checkbox = await screen.findByRole("checkbox", { name: "检索 restored.txt" });
    expect(checkbox).toHaveProperty("checked", true);
    await waitFor(() => expect(documentLoads).toBe(2));
    await waitFor(() =>
      expect(
        Array.from(document.querySelectorAll(".workspace-file-row .workspace-file-name")).map(
          (element) => element.textContent,
        ),
      ).toContain("restored.txt"),
    );
    expect(screen.queryByText("application")).toBeNull();
  });
  it("shows newest uploads first with distinct accessible status stages", async () => {
    const fetchMock = mockFetch();
    let uploadCount = 0;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(request.url, "http://localhost");
      if (url.pathname === "/api/workspaces") return json(bootstrap);
      if (url.pathname === "/api/documents")
        return json({ knowledgeBases: [{ id: "kb-1", name: "KB 1" }], files: [] });
      if (url.pathname === "/api/sessions" && request.method === "GET")
        return json({ items: [], next_cursor: null });
      if (url.pathname === "/api/sessions/bootstrap" && request.method === "PUT") {
        const body = JSON.parse(await request.clone().text()) as { workspace_id: string };
        return json({
          session: {
            id: "blank-1",
            workspace_id: body.workspace_id,
            title: "新对话",
            workflow_id: "blank",
            message_count: 0,
            active_turn: null,
            messages: { items: [], next_cursor: null },
            created_at: "",
            updated_at: "",
          },
          created: true,
        });
      }
      if (url.pathname === "/api/knowledge-bases/kb-1/documents") {
        const fileName =
          ["old.txt", "completed.txt", "failed.txt", "newest.txt"][uploadCount++] ?? "unknown.txt";
        if (fileName === "failed.txt") return new Response("conflict", { status: 409 });
        return json({
          id: `doc-${fileName}`,
          knowledgeBaseId: "kb-1",
          name: fileName,
          fileType: "Text",
          sizeBytes: 1,
          parseStatus: fileName === "completed.txt" ? "completed" : "processing",
          enableStatus: "enabled",
          errorMessage: "",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          processedAt: null,
        });
      }
      if (url.pathname.includes("/cards")) return json([]);
      throw new Error(`Unexpected ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    await screen.findByText("KB 1");
    const input = screen.getByLabelText("上传到 KB 1");
    fireEvent.change(input, {
      target: { files: [new File(["old"], "old.txt", { type: "text/plain" })] },
    });
    await screen.findByText("正在解析");
    fireEvent.change(input, {
      target: { files: [new File(["done"], "completed.txt", { type: "text/plain" })] },
    });
    await screen.findByText("解析完成");
    fireEvent.change(input, {
      target: { files: [new File(["bad"], "failed.txt", { type: "text/plain" })] },
    });
    await screen.findByText("上传失败");
    expect(screen.getByText("解析完成")).toBeTruthy();
    expect(screen.getByText("上传失败")).toBeTruthy();

    fireEvent.change(input, {
      target: { files: [new File(["new"], "newest.txt", { type: "text/plain" })] },
    });
    await screen.findByText("newest.txt");
    const uploadNames = Array.from(
      document.querySelectorAll(".workspace-file-row .workspace-file-name"),
    ).map((element) => element.textContent);
    expect(uploadNames).toEqual(["newest.txt", "failed.txt", "completed.txt", "old.txt"]);
  });
  it("switches isolated catalogs and makes unknown roles read-only", async () => {
    const fetchMock = mockFetch();
    vi.stubGlobal("fetch", fetchMock);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    await screen.findByText("KB 1");
    fireEvent.click(screen.getByRole("button", { name: /KB 1/ }));
    await screen.findByText("Document 1");
    await chooseWorkspace("Beta");
    await screen.findByText("KB 2");
    fireEvent.click(screen.getByRole("button", { name: /KB 2/ }));
    await screen.findByText("Document 2");
    expect(screen.queryByText("Document 1")).toBeNull();
    expect(workspaceSwitcher().textContent).toContain("只读");
    expect(screen.getByRole("button", { name: "新建会话" })).toBeTruthy();
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input instanceof Request ? input.url : input).includes("workspace_id=2"),
      ),
    ).toBe(true);
  });
  it("keeps the active workspace available when switching fails and retries", async () => {
    const fetchMock = mockFetch();
    let switchAttempts = 0;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(request.url, "http://localhost");
      if (url.pathname === "/api/workspaces") return json(bootstrap);
      if (url.pathname === "/api/workspaces/switch") {
        switchAttempts += 1;
        if (switchAttempts === 1)
          return new Response(
            JSON.stringify({ success: false, error: { message: "切换被拒绝" } }),
            {
              status: 403,
              headers: { "Content-Type": "application/json" },
            },
          );
        return json(bootstrap.workspaces[1]);
      }
      if (url.pathname === "/api/documents")
        return json(catalog(url.searchParams.get("workspace_id") ?? ""));
      if (url.pathname === "/api/sessions" && request.method === "GET")
        return json({ items: [], next_cursor: null });
      if (url.pathname === "/api/sessions/bootstrap" && request.method === "PUT") {
        const body = JSON.parse(await request.clone().text()) as { workspace_id: string };
        return json({
          session: {
            id: `blank-${body.workspace_id}`,
            workspace_id: body.workspace_id,
            title: "新对话",
            workflow_id: "blank",
            message_count: 0,
            active_turn: null,
            messages: { items: [], next_cursor: null },
            created_at: "",
            updated_at: "",
          },
          created: true,
        });
      }
      if (url.pathname.includes("/cards")) return json([]);
      throw new Error(`Unexpected ${request.method} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    await screen.findByText("KB 1");
    await chooseWorkspace("Beta");

    expect((await screen.findByRole("alert")).textContent).toContain(
      "当前账号没有执行这项操作的权限。",
    );
    expect(workspaceSwitcher().textContent).toContain("Alpha");
    expect(screen.getByText("KB 1")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    await screen.findByText("KB 2");
    expect(workspaceSwitcher().textContent).toContain("Beta");
  });
  it("shows the tenant-required empty state", async () => {
    const fetchMock = mockFetch();
    fetchMock.mockImplementationOnce(async () =>
      json({ ...bootstrap, workspaces: [], activeWorkspaceId: null, tenantRequired: true }),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    await waitFor(() => expect(workspaceSwitcher().textContent).toContain("没有可用知识空间"));
    expect(screen.getByText(/当前还没有可用知识空间/)).toBeTruthy();
  });
  it("keeps section selection distinct from precise evidence highlighting", async () => {
    const fetchMock = mockFetch();
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
      if (url.pathname === "/api/workspaces") return json(bootstrap);
      if (url.pathname === "/api/documents") return json(catalog("1"));
      if (url.pathname === "/api/sessions")
        return json({
          items: [
            {
              id: "session",
              workspace_id: "1",
              title: "Citation",
              workflow_id: "blank",
              message_count: 1,
              active_turn: null,
              created_at: "",
              updated_at: "",
            },
          ],
          next_cursor: null,
        });
      if (url.pathname === "/api/sessions/session")
        return json({
          id: "session",
          workspace_id: "1",
          title: "Citation",
          workflow_id: "blank",
          message_count: 1,
          active_turn: null,
          messages: {
            items: [
              {
                id: "assistant-message",
                sequence: 1,
                role: "assistant",
                parts: [
                  { type: "claim", text: "Exact claim.", reference_ids: ["reference"] },
                  { type: "claim", text: "Later claim.", reference_ids: ["later-reference"] },
                ],
                references: [
                  {
                    id: "reference",
                    ordinal: 1,
                    document_id: "doc-1",
                    section_id: "section-1",
                    evidence: { start: 0, end: 15, text: "Exact evidence." },
                  },
                  {
                    id: "later-reference",
                    ordinal: 2,
                    document_id: "doc-1",
                    section_id: "section-2",
                    evidence: { start: 0, end: 15, text: "Later evidence." },
                  },
                ],
                created_at: "",
                turn_id: null,
                turn_status: null,
              },
            ],
            next_cursor: null,
          },
          created_at: "",
          updated_at: "",
        });
      if (url.pathname === "/api/documents/doc-1")
        return json({
          id: "doc-1",
          name: "Evidence",
          sections: [
            {
              id: "section-1",
              heading: "Section",
              markdown: "Exact evidence. Unrelated content that must not be highlighted.",
            },
            {
              id: "section-2",
              heading: "Later section",
              markdown: "Later evidence.",
            },
          ],
        });
      if (url.pathname.includes("/cards")) return json([]);
      throw new Error(`Unexpected ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const scrollIntoView = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input instanceof Request ? input.url : input).includes("/api/documents/doc-1"),
      ),
    ).toBe(false);
    fireEvent.click(await screen.findByRole("tab", { name: "会话" }));
    (await screen.findByRole("button", { name: "查看引用 1：Exact claim." })).click();
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "查看引用 1：Exact claim." })
          .getAttribute("aria-pressed"),
      ).toBe("true"),
    );
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input instanceof Request ? input.url : input).includes("/api/documents/doc-1"),
        ),
      ).toBe(true),
    );

    await waitFor(() => {
      const section = document.querySelector(".workspace-source-section.workspace-highlight");
      const mark = document.querySelector("mark.workspace-evidence-highlight");
      expect(section).not.toBeNull();
      expect(section?.classList.contains("workspace-highlight")).toBe(true);
      expect(mark?.textContent).toBe("Exact evidence.");
      expect(mark).not.toBe(section);
      expect(section?.textContent).toContain("Unrelated content that must not be highlighted.");
    });

    const laterButton = screen.getByRole("button", { name: "查看引用 2：Later claim." });
    laterButton.click();
    await waitFor(() =>
      expect(document.querySelector("mark.workspace-evidence-highlight")?.textContent).toBe(
        "Later evidence.",
      ),
    );

    const firstButton = screen.getByRole("button", { name: "查看引用 1：Exact claim." });
    firstButton.click();
    await waitFor(() => {
      expect(document.querySelector("mark.workspace-evidence-highlight")?.textContent).toBe(
        "Exact evidence.",
      );
      const lastTarget = scrollIntoView.mock.instances.at(-1) as HTMLElement | undefined;
      expect(lastTarget?.isConnected).toBe(true);
      expect(lastTarget?.textContent).toBe("Exact evidence.");
    });

    const scrollCount = scrollIntoView.mock.calls.length;
    firstButton.click();
    await waitFor(() => expect(scrollIntoView.mock.calls.length).toBeGreaterThan(scrollCount));
  });

  it("scrolls to evidence after the verified previous version renders", async () => {
    const fetchMock = mockFetch();
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(request.url, "http://localhost");
      if (url.pathname === "/api/workspaces") return json(bootstrap);
      if (url.pathname === "/api/documents") return json(catalog("1"));
      if (url.pathname === "/api/sessions")
        return json({
          items: [
            {
              id: "session",
              workspace_id: "1",
              title: "Historical citation",
              workflow_id: "blank",
              message_count: 1,
              active_turn: null,
              created_at: "",
              updated_at: "",
            },
          ],
          next_cursor: null,
        });
      if (url.pathname === "/api/sessions/session")
        return json({
          id: "session",
          workspace_id: "1",
          title: "Historical citation",
          workflow_id: "blank",
          message_count: 1,
          active_turn: null,
          messages: {
            items: [
              {
                id: "assistant-message",
                sequence: 1,
                role: "assistant",
                parts: [{ type: "claim", text: "Historical claim.", reference_ids: ["reference"] }],
                references: [
                  {
                    version: 2,
                    id: "reference",
                    fingerprint: "fingerprint",
                    kind: "sentence",
                    snapshot: { text: "Original evidence.", raw: "Original evidence." },
                    memberships: [],
                    spans: [
                      {
                        documentId: "doc-1",
                        sectionId: "section",
                        chunkId: "chunk",
                        parseAttempt: 1,
                        revision: {
                          markdownSha256: "markdown-v1",
                          imageManifestSha256: null,
                          mappingSchemaVersion: 2,
                        },
                        source: { start: 0, end: 18, text: "Original evidence." },
                        rendered: { start: 0, end: 18, text: "Original evidence." },
                      },
                    ],
                  },
                ],
                citation_status: "complete",
                created_at: "",
                turn_id: null,
                turn_status: null,
              },
            ],
            next_cursor: null,
          },
          created_at: "",
          updated_at: "",
        });
      if (url.pathname === "/api/documents/doc-1") {
        const attempt = url.searchParams.get("attempt");
        return json({
          id: "doc-1",
          name: "Evidence",
          parseAttempt: attempt ? 1 : 2,
          revision: {
            markdownSha256: attempt ? "markdown-v1" : "markdown-v2",
            imageManifestSha256: null,
            mappingSchemaVersion: 2,
          },
          sections: [
            {
              id: "section",
              heading: "Section",
              level: 1,
              markdown: attempt ? "Original evidence." : "Changed evidence.",
            },
          ],
        });
      }
      if (url.pathname.includes("/cards")) return json([]);
      throw new Error(`Unexpected ${request.method} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const scrollIntoView = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    fireEvent.click(await screen.findByRole("tab", { name: "会话" }));
    fireEvent.click(await screen.findByRole("button", { name: "查看引用 1：Historical claim." }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          new URL(
            input instanceof Request ? input.url : String(input),
            "http://localhost",
          ).searchParams.has("attempt"),
        ),
      ).toBe(true),
    );
    await screen.findByText("可验证的上一版本");
    await waitFor(() => {
      const target = scrollIntoView.mock.instances.at(-1) as HTMLElement | undefined;
      expect(target?.isConnected).toBe(true);
      expect(target?.textContent).toBe("Original evidence.");
    });
  });

  it("renders one citation point per unit and highlights each legacy source range", async () => {
    const markdown = "First **evidence**.\n\nSecond [evidence](https://example.test).";
    const first = "First **evidence**.";
    const second = "Second [evidence](https://example.test).";
    const secondStart = markdown.indexOf(second);
    const fetchMock = mockFetch();
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
      if (url.pathname === "/api/workspaces") return json(bootstrap);
      if (url.pathname === "/api/documents") return json(catalog("1"));
      if (url.pathname === "/api/sessions")
        return json({
          items: [
            {
              id: "session",
              workspace_id: "1",
              title: "Merged citation",
              workflow_id: "blank",
              message_count: 1,
              active_turn: null,
              created_at: "",
              updated_at: "",
            },
          ],
          next_cursor: null,
        });
      if (url.pathname === "/api/sessions/session")
        return json({
          id: "session",
          workspace_id: "1",
          title: "Merged citation",
          workflow_id: "blank",
          message_count: 1,
          active_turn: null,
          messages: {
            items: [
              {
                id: "assistant-message",
                sequence: 1,
                role: "assistant",
                parts: [
                  { type: "claim", text: "Merged claim.", reference_ids: ["second", "first"] },
                ],
                references: [
                  {
                    id: "first",
                    ordinal: 9,
                    document_id: "doc-1",
                    section_id: "section-1",
                    evidence: { start: 0, end: first.length, text: first },
                  },
                  {
                    id: "second",
                    ordinal: 9,
                    document_id: "doc-1",
                    section_id: "section-1",
                    evidence: {
                      start: secondStart,
                      end: secondStart + second.length,
                      text: second,
                    },
                  },
                ],
                created_at: "",
                turn_id: null,
                turn_status: null,
              },
            ],
            next_cursor: null,
          },
          created_at: "",
          updated_at: "",
        });
      if (url.pathname === "/api/documents/doc-1")
        return json({
          id: "doc-1",
          name: "Evidence",
          sections: [{ id: "section-1", heading: "Section", markdown }],
        });
      if (url.pathname.includes("/cards")) return json([]);
      throw new Error(`Unexpected ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    fireEvent.click(await screen.findByRole("tab", { name: "会话" }));
    const firstButton = await screen.findByRole("button", {
      name: "查看引用 1：Merged claim.",
    });
    const secondButton = screen.getByRole("button", {
      name: "查看引用 2：Merged claim.",
    });
    expect(screen.queryByText("9")).toBeNull();
    firstButton.click();
    await waitFor(() => {
      expect(firstButton.getAttribute("aria-pressed")).toBe("true");
      expect(document.querySelector("mark.workspace-evidence-highlight")?.textContent).toBe(
        "Second evidence.",
      );
    });
    secondButton.click();
    await waitFor(() => {
      expect(secondButton.getAttribute("aria-pressed")).toBe("true");
      expect(document.querySelector("mark.workspace-evidence-highlight")?.textContent).toBe(
        "First evidence.",
      );
    });
  });

  it("shows and resets a compact fallback card for snapshot-only citations", async () => {
    const scrollHeight = vi
      .spyOn(HTMLElement.prototype, "scrollHeight", "get")
      .mockReturnValue(100);
    const clientHeight = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(80);
    const fetchMock = mockFetch();
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
      if (url.pathname === "/api/workspaces") return json(bootstrap);
      if (url.pathname === "/api/documents") return json(catalog("1"));
      if (url.pathname === "/api/sessions")
        return json({
          items: [
            {
              id: "session",
              workspace_id: "1",
              title: "Fallback citation",
              workflow_id: "blank",
              message_count: 1,
              active_turn: null,
              created_at: "",
              updated_at: "",
            },
          ],
          next_cursor: null,
        });
      if (url.pathname === "/api/sessions/session")
        return json({
          id: "session",
          workspace_id: "1",
          title: "Fallback citation",
          workflow_id: "blank",
          message_count: 1,
          active_turn: null,
          messages: {
            items: [
              {
                id: "assistant-message",
                sequence: 1,
                role: "assistant",
                parts: [
                  { type: "claim", text: "First claim.", reference_ids: ["snapshot-one"] },
                  { type: "claim", text: "Second claim.", reference_ids: ["snapshot-two"] },
                ],
                references: [
                  {
                    version: 2,
                    id: "snapshot-one",
                    fingerprint: "one",
                    kind: "sentence",
                    snapshot: {
                      text: "First snapshot line one.\nline two.\nline three.\nline four.\nline five.",
                      raw: "internal raw one",
                    },
                    memberships: [],
                    spans: [],
                  },
                  {
                    version: 2,
                    id: "snapshot-two",
                    fingerprint: "two",
                    kind: "sentence",
                    snapshot: { text: "Second snapshot", raw: "internal raw two" },
                    memberships: [],
                    spans: [],
                  },
                ],
                citation_status: "complete",
                created_at: "",
                turn_id: null,
                turn_status: null,
              },
            ],
            next_cursor: null,
          },
          created_at: "",
          updated_at: "",
        });
      if (url.pathname.includes("/cards")) return json([]);
      throw new Error(`Unexpected ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    fireEvent.click(await screen.findByRole("tab", { name: "会话" }));
    fireEvent.click(await screen.findByRole("button", { name: "查看引用 1：First claim." }));
    expect(await screen.findByText("引用内容")).toBeTruthy();
    expect(screen.getByText("仅有检索时的引用内容，无法定位到原文")).toBeTruthy();
    expect(screen.queryByText("internal raw one")).toBeNull();
    expect(document.querySelector("mark.workspace-evidence-highlight")).toBeNull();
    const expand = await screen.findByRole("button", { name: "展开引用内容" });
    expect(expand.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(expand);
    expect(screen.getByRole("button", { name: "收起引用内容" }).getAttribute("aria-expanded")).toBe(
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: "查看引用 2：Second claim." }));
    await waitFor(() => expect(screen.getByText("Second snapshot")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "收起引用内容" })).toBeNull();
    scrollHeight.mockRestore();
    clientHeight.mockRestore();
  });

  it("opens one temporary conversation and persists it on first send", async () => {
    const requests: string[] = [];
    const fetchMock = mockFetch();
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(request.url, "http://localhost");
      if (url.pathname === "/api/sessions" && request.method === "POST") {
        requests.push("create");
        return json({
          id: "new-session",
          workspace_id: "1",
          title: "新对话",
          workflow_id: "blank",
          message_count: 0,
          active_turn: null,
          messages: { items: [], next_cursor: null },
          created_at: "",
          updated_at: "",
        });
      }
      if (url.pathname.endsWith("/messages") && request.method === "POST") {
        requests.push("send");
        return new Response(new ReadableStream({ start: (controller) => controller.close() }), {
          headers: { "Content-Type": "text/event-stream" },
        });
      }
      return mockFetch()(request);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    const create = await screen.findByRole("button", { name: "新建会话" });
    await waitFor(() => expect(create.hasAttribute("disabled")).toBe(false));
    fireEvent.click(create);
    fireEvent.click(create);
    expect(requests).toEqual([]);
    const composer = await screen.findByRole("textbox", { name: "消息内容" });
    fireEvent.input(composer, { target: { value: "First question" } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(requests).toContain("create"));
    expect(await screen.findByRole("heading", { name: "新对话" })).toBeTruthy();
  });

  it("renders streamed messages and title without switching sessions", async () => {
    const fetchMock = mockFetch();
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request =
        input instanceof Request
          ? input
          : new Request(new URL(String(input), "http://localhost"), init);
      const url = new URL(request.url, "http://localhost");
      if (url.pathname === "/api/workspaces") return json(bootstrap);
      if (url.pathname === "/api/documents") return json(catalog("1"));
      if (url.pathname === "/api/sessions")
        return json({
          items: [
            {
              id: "session",
              workspace_id: "1",
              title: "Original title",
              workflow_id: "blank",
              message_count: 0,
              active_turn: null,
              created_at: "",
              updated_at: "",
            },
          ],
          next_cursor: null,
        });
      if (url.pathname === "/api/sessions/session/messages") {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            streamController = controller;
            controller.enqueue(
              new TextEncoder().encode(
                [
                  'event: start\ndata: {"turn_id":"00000000-0000-4000-8000-000000000001","message_id":"00000000-0000-4000-8000-000000000002"}\n\n',
                  'event: title\ndata: {"turn_id":"00000000-0000-4000-8000-000000000001","title":"Generated title"}\n\n',
                  'event: delta\ndata: {"turn_id":"00000000-0000-4000-8000-000000000001","text":"**partial**"}\n\n',
                ].join(""),
              ),
            );
          },
        });
        return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
      }
      if (url.pathname === "/api/sessions/session")
        return json({
          id: "session",
          workspace_id: "1",
          title: "Original title",
          workflow_id: "blank",
          message_count: 0,
          active_turn: null,
          messages: { items: [], next_cursor: null },
          created_at: "",
          updated_at: "",
        });
      if (url.pathname.includes("/cards")) return json([]);
      throw new Error(`Unexpected ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    await screen.findAllByText("Original title");
    const input = screen.getByLabelText("消息内容");
    fireEvent.input(input, { target: { value: "ZooKeeper?" } });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "发送" })).toHaveProperty("disabled", false),
    );
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([request]) =>
          String(request instanceof Request ? request.url : request).includes(
            "/api/sessions/session/messages",
          ),
        ),
      ).toBe(true),
    );
    const streamRequest = fetchMock.mock.calls
      .map(([request, init]) =>
        request instanceof Request
          ? request
          : new Request(new URL(String(request), "http://localhost"), init),
      )
      .find((request) => request.url.includes("/api/sessions/session/messages"));
    await expect(streamRequest?.clone().json()).resolves.toEqual({
      message: "ZooKeeper?",
      knowledge_ids: ["doc-1"],
    });

    await screen.findByText("partial");
    expect(document.querySelector(".workspace-assistant-bubble strong")?.textContent).toBe(
      "partial",
    );
    expect(screen.getByRole("status").textContent).toBe("AI 正在回复，内容尚未完成");
    expect(document.querySelectorAll(".workspace-response-spinner")).toHaveLength(1);
    expect(screen.queryByText("Terminal answer")).toBeNull();
    const streamingArticle = document
      .querySelector(".workspace-assistant-bubble")
      ?.closest("article");
    streamController?.enqueue(
      new TextEncoder().encode(
        'event: delta\ndata: {"turn_id":"00000000-0000-4000-8000-000000000001","text":" update"}\n\n',
      ),
    );
    await waitFor(() =>
      expect(document.querySelector(".workspace-assistant-bubble")?.textContent).toContain(
        "partial update",
      ),
    );
    expect(document.querySelector(".workspace-assistant-bubble")?.closest("article")).toBe(
      streamingArticle,
    );
    const messageList = document.querySelector(".workspace-message-list");
    const messageScroller = messageList?.parentElement;
    Object.defineProperties(messageScroller, {
      clientHeight: { configurable: true, value: 240 },
      scrollHeight: { configurable: true, value: 960 },
    });
    streamController?.enqueue(
      new TextEncoder().encode(
        'event: complete\ndata: {"turn_id":"00000000-0000-4000-8000-000000000001","id":"00000000-0000-4000-8000-000000000003","role":"assistant","parts":[{"type":"text","text":"Terminal answer"}],"references":[]}\n\n',
      ),
    );
    streamController?.close();

    await screen.findByText("ZooKeeper?");
    await screen.findByText("Terminal answer");
    expect(screen.queryByRole("status")).toBeNull();
    expect(document.querySelector(".workspace-response-spinner")).toBeNull();
    await screen.findAllByText("Generated title");
    expect(messageList?.querySelectorAll("article")).toHaveLength(2);
    expect(screen.getByLabelText("消息内容")).toHaveProperty("value", "");
    await waitFor(() => expect(messageScroller?.scrollTop).toBe(960));
  });
  it("creates a workspace from the sidebar and activates it", async () => {
    let directory = bootstrap;
    const created = { ...bootstrap.workspaces[0], id: "3", name: "Gamma", description: "新课程" };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(request.url, "http://localhost");
      if (url.pathname === "/api/workspaces" && request.method === "POST") {
        directory = {
          ...bootstrap,
          activeWorkspaceId: "3",
          workspaces: [...bootstrap.workspaces, created],
        };
        return new Response(
          JSON.stringify({ success: true, data: { workspaceId: "3", activeWorkspaceId: "3" } }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.pathname === "/api/workspaces") return json(directory);
      if (url.pathname.endsWith("/members"))
        return json({ members: [], total: 0, page: 1, page_size: 10 });
      if (url.pathname.endsWith("/invitations"))
        return json({ invitations: [], total: 0, page: 1, page_size: 10 });
      if (url.pathname === "/api/workspaces/switch") return json(created);
      if (url.pathname === "/api/documents") return json(catalog("3"));
      if (url.pathname === "/api/sessions" && request.method === "GET")
        return json({ items: [], next_cursor: null });
      if (url.pathname === "/api/sessions/bootstrap" && request.method === "PUT")
        return json({
          session: {
            id: "blank-3",
            workspace_id: "3",
            title: "新对话",
            workflow_id: "blank",
            message_count: 0,
            active_turn: null,
            messages: { items: [], next_cursor: null },
            created_at: "",
            updated_at: "",
          },
          created: true,
        });
      if (url.pathname.includes("/cards")) return json([]);
      throw new Error(`Unexpected ${request.method} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    fireEvent.click(await screen.findByRole("button", { name: "打开知识空间管理" }));
    fireEvent.input(await screen.findByLabelText("知识空间名称"), {
      target: { value: "Gamma" },
    });
    fireEvent.input(screen.getByLabelText("知识空间描述"), {
      target: { value: "新课程" },
    });
    fireEvent.click(screen.getByRole("button", { name: "创建并进入" }));

    await waitFor(() => expect(workspaceSwitcher().textContent).toContain("Gamma"));
    expect(
      fetchMock.mock.calls.some(([input]) => {
        const request = input instanceof Request ? input : new Request(String(input));
        return new URL(request.url).pathname === "/api/workspaces" && request.method === "POST";
      }),
    ).toBe(true);
  });

  it("accepts a personal invitation and activates its workspace", async () => {
    let directory = bootstrap;
    const invited = { ...bootstrap.workspaces[0], id: "4", name: "Invited", role: "viewer" };
    let pending = true;
    const invitation = {
      id: 9,
      tenant_id: 4,
      tenant_name: "Invited",
      invitee_user_id: "u",
      role: "viewer",
      status: "pending",
      expires_at: "2026-12-31T00:00:00Z",
      created_at: "2026-07-26T00:00:00Z",
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(request.url, "http://localhost");
      if (url.pathname === "/api/workspaces/invitations/9/accept") {
        pending = false;
        directory = {
          ...bootstrap,
          activeWorkspaceId: "4",
          workspaces: [...bootstrap.workspaces, invited],
        };
        return json({ workspaceId: "4", activeWorkspaceId: "4" });
      }
      if (url.pathname === "/api/workspaces/invitations")
        return json({
          invitations: pending ? [invitation] : [],
          total: pending ? 1 : 0,
          pendingCount: pending ? 1 : 0,
        });
      if (url.pathname === "/api/workspaces") return json(directory);
      if (url.pathname === "/api/workspaces/switch") return json(invited);
      if (url.pathname === "/api/documents") return json(catalog("4"));
      if (url.pathname === "/api/sessions" && request.method === "GET")
        return json({ items: [], next_cursor: null });
      if (url.pathname === "/api/sessions/bootstrap" && request.method === "PUT")
        return json({
          session: {
            id: "blank-4",
            workspace_id: "4",
            title: "新对话",
            workflow_id: "blank",
            message_count: 0,
            active_turn: null,
            messages: { items: [], next_cursor: null },
            created_at: "",
            updated_at: "",
          },
          created: true,
        });
      if (url.pathname.includes("/cards")) return json([]);
      throw new Error(`Unexpected ${request.method} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    fireEvent.click(await screen.findByRole("button", { name: "打开知识空间管理" }));
    expect(await screen.findByText("1 个待处理邀请")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "接受" }));

    await waitFor(() => expect(workspaceSwitcher().textContent).toContain("Invited"));
  });

  // Spec FR-1 and AC-1: user and assistant selections open an editable anchored card form.
  it.each([
    ["User source", userMessageId],
    ["Assistant source", assistantMessageId],
  ])("creates a card from one persisted message containing %s", async (text, messageId) => {
    let created: Record<string, unknown> | undefined;
    vi.stubGlobal(
      "fetch",
      knowledgeCardFetch({
        onCreate: (body) => {
          created = body;
        },
      }),
    );
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    const content = await screen.findByText(text);
    const textNode = content.firstChild;
    if (!textNode) throw new Error("Expected selectable message text");
    selectRange(textNode, textNode, text);
    fireEvent.click(await screen.findByRole("button", { name: "创建卡片" }));
    vi.spyOn(window, "getSelection").mockReturnValue({
      isCollapsed: true,
      rangeCount: 0,
    } as Selection);
    window.dispatchEvent(new Event("selectionchange"));

    const editor = await screen.findByLabelText("卡片内容");
    expect((editor as HTMLTextAreaElement).value).toBe(text);
    fireEvent.input(editor, { target: { value: `${text} edited` } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(created).toEqual({
        content: `${text} edited`,
        source_session_id: sourceSessionId,
        source_message_id: messageId,
      }),
    );
    expect(screen.getByRole("tab", { name: "卡片" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText(`${text} edited`)).toBeTruthy();
  });

  // Spec 2.1 and FR-1: a selection crossing message boundaries cannot create a card.
  it("rejects a selection that spans two messages", async () => {
    vi.stubGlobal("fetch", knowledgeCardFetch({}));
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    const user = await screen.findByText("User source");
    const assistant = await screen.findByText("Assistant source");
    if (!user.firstChild || !assistant.firstChild) throw new Error("Expected message text nodes");
    selectRange(user.firstChild, assistant.firstChild, "User source Assistant source");

    expect(screen.queryByRole("button", { name: "创建卡片" })).toBeNull();
  });

  // Spec 2.1 and FR-1: blank and discontinuous selections cannot create a card.
  it.each(["blank", "multiple"])("rejects a %s selection", async (kind) => {
    vi.stubGlobal("fetch", knowledgeCardFetch({}));
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    const content = await screen.findByText("User source");
    const textNode = content.firstChild;
    if (!textNode) throw new Error("Expected selectable message text");
    if (kind === "blank") selectRange(textNode, textNode, "   ");
    else selectMultipleRanges(textNode);

    expect(screen.queryByRole("button", { name: "创建卡片" })).toBeNull();
  });

  // Personal Card creation is available to every active Workspace member.
  it("offers selection creation to a viewer", async () => {
    vi.stubGlobal("fetch", knowledgeCardFetch({ role: "viewer" }));
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    const content = await screen.findByText("User source");
    const textNode = content.firstChild;
    if (!textNode) throw new Error("Expected selectable message text");
    selectRange(textNode, textNode, "User source");

    expect(await screen.findByRole("button", { name: "创建卡片" })).toBeTruthy();
  });

  // Spec FR-1: keyboard-created selections expose the same Card action.
  it("offers card creation for a keyboard selection", async () => {
    vi.stubGlobal("fetch", knowledgeCardFetch({}));
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    const content = await screen.findByText("User source");
    const textNode = content.firstChild;
    if (!textNode) throw new Error("Expected selectable message text");
    selectRangeByKeyboard(textNode, "User source");

    expect(await screen.findByRole("button", { name: "创建卡片" })).toBeTruthy();
  });

  // Spec 2.1: a selection outside a Message clears the previous Card action.
  it("clears a stale card action when selection moves outside messages", async () => {
    vi.stubGlobal("fetch", knowledgeCardFetch({}));
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    const message = await screen.findByText("User source");
    if (!message.firstChild) throw new Error("Expected selectable message text");
    selectRangeByKeyboard(message.firstChild, "User source");
    expect(await screen.findByRole("button", { name: "创建卡片" })).toBeTruthy();

    const heading = screen.getByText("当前会话");
    if (!heading.firstChild) throw new Error("Expected selectable external text");
    selectRangeByKeyboard(heading.firstChild, "当前会话");

    expect(screen.queryByRole("button", { name: "创建卡片" })).toBeNull();
  });

  // Spec FR-1: Card initial content preserves visible Markdown block boundaries.
  it("preserves line breaks in a multi-paragraph selection", async () => {
    vi.stubGlobal(
      "fetch",
      knowledgeCardFetch({
        messages: [sourceMessage(assistantMessageId, 1, "assistant", "Alpha\n\nBeta")],
      }),
    );
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    await screen.findByText("Beta");
    const paragraphs = document.querySelectorAll(".workspace-assistant-bubble p");
    const alpha = Array.from(paragraphs).find((element) => element.textContent === "Alpha");
    const beta = Array.from(paragraphs).find((element) => element.textContent === "Beta");
    if (!alpha || !beta) throw new Error("Expected Markdown paragraphs");
    if (!alpha.firstChild || !beta.firstChild) throw new Error("Expected Markdown paragraphs");
    selectBlockRange(alpha.firstChild, beta.firstChild);
    fireEvent.click(await screen.findByRole("button", { name: "创建卡片" }));

    expect(((await screen.findByLabelText("卡片内容")) as HTMLTextAreaElement).value).toBe(
      "Alpha\nBeta",
    );
  });

  // Spec FR-1: Card initial content preserves visible Markdown table cell boundaries.
  it("preserves separators in a multi-cell table selection", async () => {
    vi.stubGlobal(
      "fetch",
      knowledgeCardFetch({
        messages: [
          sourceMessage(
            assistantMessageId,
            1,
            "assistant",
            "| Left | Right |\n| --- | --- |\n| Cell one | Cell two |",
          ),
        ],
      }),
    );
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    const first = await screen.findByText("Cell one");
    const second = await screen.findByText("Cell two");
    if (!first.firstChild || !second.firstChild) throw new Error("Expected Markdown cells");
    selectTableRange(first.firstChild, second.firstChild);
    fireEvent.click(await screen.findByRole("button", { name: "创建卡片" }));

    expect(((await screen.findByLabelText("卡片内容")) as HTMLTextAreaElement).value).toBe(
      "Cell one\tCell two",
    );
  });

  // Spec FR-2 and FR-3: card controls are independent from source navigation.
  it("edits and deletes a card without triggering its source action", async () => {
    const { controller } = boardController();
    const onSourceOpened = vi.fn();
    render(() => <BoardPanel controller={controller} onSourceOpened={onSourceOpened} />);

    fireEvent.click(screen.getByRole("button", { name: /编辑卡片/ }));
    expect(controller.openCardSource).not.toHaveBeenCalled();
    const editor = screen.getByLabelText("卡片内容");
    fireEvent.input(editor, { target: { value: "Rewritten card" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(controller.updateCard).toHaveBeenCalledWith(cardId, "Rewritten card"),
    );
    expect(controller.openCardSource).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /删除卡片/ }));
    expect(await screen.findByRole("dialog", { name: "删除卡片" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "取消" }).className).toContain(
      "workspace-dialog-cancel",
    );
    expect(screen.getByRole("button", { name: "确认" }).className).toContain(
      "workspace-dialog-confirm-danger",
    );
    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() => expect(controller.deleteCard).toHaveBeenCalledWith(cardId));
    expect(controller.openCardSource).not.toHaveBeenCalled();
  });

  // Spec FR-3 and AC-3: the card body opens the source and reports the target to the page.
  it("uses the card body as the source navigation control", async () => {
    const { controller } = boardController();
    const onSourceOpened = vi.fn();
    render(() => <BoardPanel controller={controller} onSourceOpened={onSourceOpened} />);

    fireEvent.click(screen.getByRole("button", { name: "Card source" }));

    await waitFor(() => expect(controller.openCardSource).toHaveBeenCalledWith(cardId));
    expect(onSourceOpened).toHaveBeenCalledWith(assistantMessageId);
  });

  // Spec 4.1 and AC-3: legacy cards remain readable with a uniform unavailable state.
  it("shows unavailable source state for a readable legacy card", () => {
    const { controller } = boardController("owner", "unavailable");
    render(() => <BoardPanel controller={controller} onSourceOpened={vi.fn()} />);

    expect(screen.getByText("Card source")).toBeTruthy();
    expect(screen.getByText("来源不可用")).toBeTruthy();
    fireEvent.click(screen.getByText("Card source"));
    expect(controller.openCardSource).not.toHaveBeenCalled();
  });

  // Personal Card mutation is available to viewers.
  it("shows Card mutation controls for viewers", () => {
    const { controller } = boardController("viewer");
    render(() => <BoardPanel controller={controller} onSourceOpened={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Card source" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /编辑卡片/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /删除卡片/ })).toBeTruthy();
  });

  // Board layout regression: long cards must not hide later cards outside the panel viewport.
  it("keeps board content in an independent vertical scroll container", async () => {
    vi.stubGlobal(
      "fetch",
      knowledgeCardFetch({
        cards: [
          {
            id: cardId,
            workspace_id: "1",
            content: "Long card content ".repeat(200),
            position: 0,
            source_session_id: sourceSessionId,
            source_message_id: assistantMessageId,
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
          },
        ],
      }),
    );
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    const boardTab = await screen.findByRole("tab", { name: "卡片" });
    fireEvent.click(boardTab);
    const boardPanel = (await screen.findByRole("region", { name: "卡片" })).closest(
      '[role="tabpanel"]',
    );

    expect(boardPanel?.classList.contains("overflow-y-auto")).toBe(true);
  });

  // Spec FR-3 and AC-3: opening an old source loads and scrolls to its target message.
  it("loads an unlisted source session and scrolls to its target message", async () => {
    const archivedSessionId = "00000000-0000-4000-8000-000000000005";
    const archivedMessageId = "00000000-0000-4000-8000-000000000006";
    const scrollIntoView = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
    vi.stubGlobal(
      "fetch",
      knowledgeCardFetch({
        cards: [
          {
            id: cardId,
            workspace_id: "1",
            content: "Card source",
            position: 0,
            source_session_id: archivedSessionId,
            source_message_id: archivedMessageId,
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
          },
        ],
        sourceSession: {
          id: archivedSessionId,
          workspace_id: "1",
          title: "Archived source",
          workflow_id: "blank",
          message_count: 1,
          active_turn: null,
          messages: {
            items: [sourceMessage(archivedMessageId, 20, "assistant", "Archived target")],
            next_cursor: "20",
          },
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
        targetMessageId: archivedMessageId,
      }),
    );
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    fireEvent.click(await screen.findByRole("tab", { name: "卡片" }));
    fireEvent.click(await screen.findByRole("button", { name: "Card source" }));

    await screen.findByText("Archived target");
    await waitFor(() =>
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "center", behavior: "smooth" }),
    );
  });
});
