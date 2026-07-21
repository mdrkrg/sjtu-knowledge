import { Route, Router } from "@solidjs/router";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspacePage } from "./WorkspacePage";

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: query === "(min-width: 1280px)",
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }),
});
Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
  configurable: true,
  value: vi.fn(),
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const documentResponse = {
  id: "zookeeper",
  name: "ZooKeeper",
  sections: [
    {
      id: "zookeeper-abstract",
      heading: "Abstract",
      level: 2,
      markdown: "## Abstract\nZooKeeper coordinates systems.",
    },
  ],
};
const etcdDocumentResponse = {
  id: "etcd",
  name: "etcd",
  sections: [
    {
      id: "etcd-configuration",
      heading: "Configuration",
      level: 2,
      markdown: "## Configuration\netcd stores cluster configuration.",
    },
  ],
};
const workspace = {
  id: 10000,
  name: "SE2303-01 软件工程",
  description: "",
  status: "active",
  created_at: "now",
  updated_at: "now",
};
const alice = {
  id: "mock-user-alice",
  username: "alice",
  email: "alice@example.com",
  avatar: null,
  tenant_id: 20001,
};
const session = {
  id: "session-1",
  workspace_id: String(workspace.id),
  title: "ZooKeeper",
  workflow_id: "blank",
  created_at: "now",
  updated_at: "now",
  message_count: 0,
  messages: [],
};
const answer = {
  id: "answer",
  role: "assistant",
  references: [
    {
      id: "ref-1",
      ordinal: 1,
      document_id: "zookeeper",
      section_id: "zookeeper-abstract",
      evidence: { start: 12, end: 42, text: "ZooKeeper coordinates systems." },
    },
    {
      id: "ref-2",
      ordinal: 2,
      document_id: "zookeeper",
      section_id: "zookeeper-abstract",
      evidence: { start: 12, end: 42, text: "ZooKeeper coordinates systems." },
    },
  ],
  parts: [
    {
      type: "claim",
      text: "ZooKeeper coordinates systems.",
      reference_ids: ["ref-1", "ref-2"],
    },
  ],
};

function json(data: unknown, init?: ResponseInit) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
}
async function requestDetails(input: RequestInfo | URL, init?: RequestInit) {
  const url = input instanceof Request ? input.url : String(input);
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  const body = init?.body ?? (input instanceof Request ? await input.clone().text() : undefined);
  return { url, method, body };
}

const catalogResponse = {
  knowledgeBases: [
    { id: "kb-alpha", name: "Alpha" },
    { id: "kb-beta", name: "Beta" },
    { id: "kb-empty", name: "Empty" },
  ],
  files: [
    {
      id: "etcd",
      name: "etcd",
      fileType: "Markdown",
      sizeBytes: 1,
      knowledgeBaseId: "kb-alpha",
      parseStatus: "completed",
      enableStatus: "disabled",
      filePath: "local://etcd",
    },
    {
      id: "zookeeper",
      name: "ZooKeeper",
      fileType: "Markdown",
      sizeBytes: 1,
      knowledgeBaseId: "kb-beta",
      parseStatus: "completed",
      enableStatus: "enabled",
      filePath: "local://zookeeper",
    },
  ],
};

function responseFor(url: string) {
  if (url.includes("/api/documents") && !url.includes("/api/documents/"))
    return json(catalogResponse);
  if (url.includes("/documents/zookeeper")) return json(documentResponse);
  if (url.includes("/documents/etcd")) return json(etcdDocumentResponse);
  if (url.includes("/messages")) {
    const encoder = new TextEncoder();
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              `event: start\ndata: {"message_id":"m"}\n\nevent: title\ndata: {"title":"ZooKeeper 协调机制"}\n\nevent: delta\ndata: {"text":"ZooKeeper coordinates systems."}\n\nevent: complete\ndata: ${JSON.stringify(answer)}\n\n`,
            ),
          );
          controller.close();
        },
      }),
      { headers: { "Content-Type": "text/event-stream" } },
    );
  }
  if (url.includes("/api/v1/tenants"))
    return new Response(JSON.stringify({ success: true, data: { items: [workspace] } }), {
      headers: { "Content-Type": "application/json" },
    });
  if (url.includes("/api/v1/organizations/"))
    return new Response(
      JSON.stringify({
        success: true,
        data: {
          members: [
            {
              id: "member",
              user_id: "mock-user-owner",
              username: "owner",
              email: "owner@example.com",
              avatar: null,
              tenant_id: 10000,
              organization_id: "org-10000",
              role: "owner",
              joined_at: "now",
            },
          ],
          total: 1,
        },
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  if (url.includes("/cards"))
    return new Response(JSON.stringify([]), { headers: { "Content-Type": "application/json" } });
  if (url.includes("/api/sessions?workspace_id="))
    return new Response(JSON.stringify([session]), {
      headers: { "Content-Type": "application/json" },
    });
  if (url.includes("/api/sessions/"))
    return new Response(JSON.stringify(session), {
      headers: { "Content-Type": "application/json" },
    });
  throw new Error(`Unexpected request: ${url}`);
}

describe("WorkspacePage", () => {
  it("sends chat without selecting a catalog file", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) =>
      responseFor(input instanceof Request ? input.url : String(input)),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    await screen.findByText("显示 2 个文件");
    const alpha = screen.getByRole("button", { name: "展开知识库 Alpha" });
    const beta = screen.getByRole("button", { name: "展开知识库 Beta" });
    const empty = screen.getByRole("button", { name: "展开知识库 Empty" });
    expect(alpha.getAttribute("aria-expanded")).toBe("false");
    expect(beta.getAttribute("aria-expanded")).toBe("false");
    expect(empty.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: /etcd/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /ZooKeeper/ })).toBeNull();

    fireEvent.click(alpha);
    fireEvent.click(screen.getByRole("button", { name: /etcd/ }));
    await screen.findByRole("heading", { name: "Configuration", level: 3 });
    expect(screen.queryByRole("heading", { name: "Abstract", level: 3 })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "收起知识库 Alpha" }));
    expect(document.querySelector(".workspace-knowledge-base-content button")).toBeNull();

    fireEvent.input(screen.getByRole("textbox", { name: "搜索文件" }), {
      target: { value: "ZooKeeper" },
    });
    const searchingBeta = screen.getByRole("button", { name: "搜索期间展开知识库 Beta" });
    expect(searchingBeta.hasAttribute("disabled")).toBe(true);
    expect(searchingBeta.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /ZooKeeper/ }));
    await screen.findByRole("heading", { name: "Abstract", level: 3 });
    fireEvent.input(screen.getByRole("textbox", { name: "搜索文件" }), { target: { value: "" } });
    expect(
      screen.getByRole("button", { name: "展开知识库 Beta" }).getAttribute("aria-expanded"),
    ).toBe("false");

    fireEvent.click(screen.getByRole("button", { name: "展开知识库 Empty" }));
    await screen.findByText("该知识库暂无文件");
    fireEvent.click(screen.getByRole("button", { name: "展开知识库 Alpha" }));
    fireEvent.click(screen.getByRole("button", { name: /etcd/ }));
    await screen.findByRole("heading", { name: "Configuration", level: 3 });
    const composer = await screen.findByRole("textbox", { name: "消息内容" });
    fireEvent.input(composer, { target: { value: "What is ZooKeeper?" } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input instanceof Request ? input.url : input).includes("/messages"),
        ),
      ).toBe(true),
    );
    const messageCall = fetchMock.mock.calls.find(([input]) =>
      String(input instanceof Request ? input.url : input).includes("/messages"),
    );
    expect(messageCall).toBeDefined();
    const init = messageCall?.[1] as RequestInit | undefined;
    expect(init?.body).toBe(JSON.stringify({ message: "What is ZooKeeper?" }));
    const firstReference = await screen.findByRole("button", {
      name: "查看引用 1：ZooKeeper coordinates systems.",
    });
    fireEvent.click(firstReference);
    await waitFor(() => expect(firstReference.getAttribute("aria-pressed")).toBe("true"));
    await screen.findByRole("heading", { name: "Abstract", level: 3 });
    expect(screen.queryByRole("heading", { name: "Configuration", level: 3 })).toBeNull();
    expect(screen.getByText("ZooKeeper coordinates systems.", { selector: "mark" })).toBeTruthy();
  });
  it("opens owner collaboration controls and assigns read-only access", async () => {
    const requests: { method: string; url: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const details = await requestDetails(input, init);
        const body = details.body ? JSON.parse(String(details.body)) : undefined;
        requests.push({
          method: details.method,
          url: new URL(details.url, "http://localhost").pathname,
          body,
        });
        if (details.url.includes("/search-users")) return json({ success: true, data: [alice] });
        if (details.url.includes("/api/v1/knowledge-bases/") && details.url.includes("/shares"))
          return json({ success: true, data: { shares: [], total: 0 } });
        if (details.url.includes("/invite"))
          return json(
            { success: true, data: { message: "Member added successfully" } },
            { status: 201 },
          );
        if (details.url.includes("/members/")) return json({ success: true, data: null });
        return responseFor(details.url);
      }),
    );
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    fireEvent.click(await screen.findByRole("button", { name: "资料与会话" }));
    await waitFor(() =>
      expect(requests).toContainEqual({
        method: "GET",
        url: "/api/v1/organizations/org-10000/members",
        body: undefined,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "协作权限" }));
    await screen.findByRole("dialog", { name: "协作权限" });
    fireEvent.input(screen.getByRole("textbox", { name: "搜索用户" }), {
      target: { value: "alice" },
    });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    await screen.findByText("alice · alice@example.com");
    fireEvent.click(screen.getByRole("button", { name: "授予只读" }));
    await waitFor(() =>
      expect(requests).toContainEqual({
        method: "POST",
        url: "/api/v1/organizations/org-10000/invite",
        body: { user_id: "mock-user-alice", role: "viewer" },
      }),
    );
  });

  it("renders viewer workspaces without mutation or administration controls", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = (await requestDetails(input)).url;
        if (url.includes("/api/v1/tenants"))
          return json({ success: true, data: { items: [{ ...workspace, id: 20001 }] } });
        if (url.includes("/api/v1/organizations/"))
          return json({
            success: true,
            data: {
              members: [
                {
                  id: "member-viewer",
                  user_id: "mock-user-owner",
                  organization_id: "org-20001",
                  role: "viewer",
                  joined_at: "now",
                },
              ],
              total: 1,
            },
          });
        if (url.includes("/cards")) return json([]);
        if (url.includes("/api/sessions?workspace_id="))
          return json([{ ...session, workspace_id: "20001" }]);
        if (url.includes("/api/sessions/")) return json({ ...session, workspace_id: "20001" });
        return responseFor(url);
      }),
    );
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));

    fireEvent.click(await screen.findByRole("button", { name: "资料与会话" }));
    expect(await screen.findByText("只读")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "协作权限" })).toBeNull();
    expect(screen.queryByRole("button", { name: "新建 Session" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "消息内容" })).toBeNull();
    expect(screen.queryByRole("button", { name: "勾选显示项" })).toBeNull();
  });
});
