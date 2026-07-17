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
  ],
  parts: [{ type: "claim", text: "ZooKeeper coordinates systems.", reference_ids: ["ref-1"] }],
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

function responseFor(url: string) {
  if (url.includes("/documents/"))
    return new Response(JSON.stringify(documentResponse), {
      headers: { "Content-Type": "application/json" },
    });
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
  it("streams a cited answer after backend session bootstrap", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        responseFor(input instanceof Request ? input.url : String(input)),
      ),
    );
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    const composer = await screen.findByRole("textbox", { name: "消息内容" });
    fireEvent.input(composer, { target: { value: "What is ZooKeeper?" } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "查看引用 1：ZooKeeper coordinates systems." }),
      ).toBeTruthy(),
    );
    expect(screen.getAllByText("ZooKeeper 协调机制").length).toBeGreaterThan(0);
  });
  it("opens owner collaboration controls and assigns read-only access", async () => {
    const requests: { method: string; url: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const details = await requestDetails(input, init);
        const url = details.url;
        const rawBody = await details.body;
        const body = typeof rawBody === "string" && rawBody ? JSON.parse(rawBody) : undefined;
        requests.push({
          method: details.method,
          url: new URL(url, "http://localhost").pathname,
          body,
        });
        if (url.includes("/search-users")) return json({ success: true, data: [alice] });
        if (url.includes("/api/v1/knowledge-bases/") && url.includes("/shares"))
          return json({ success: true, data: { shares: [], total: 0 } });
        if (url.includes("/invite"))
          return json(
            { success: true, data: { message: "Member added successfully" } },
            { status: 201 },
          );
        if (url.includes("/members/")) return json({ success: true, data: null });
        return responseFor(url);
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
    expect(await screen.findByRole("dialog", { name: "协作权限" })).toBeTruthy();
    fireEvent.input(screen.getByRole("textbox", { name: "搜索用户" }), {
      target: { value: "alice" },
    });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    expect(await screen.findByText("alice · alice@example.com")).toBeTruthy();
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
