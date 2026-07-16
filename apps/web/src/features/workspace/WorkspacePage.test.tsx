import { Route, Router } from "@solidjs/router";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspacePage } from "./WorkspacePage";

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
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
  id: "00000000-0000-4000-8000-000000000001",
  name: "SE2303-01 软件工程",
  created_at: "now",
  updated_at: "now",
};
const session = {
  id: "session-1",
  workspace_id: workspace.id,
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
  if (url.endsWith("/api/workspaces"))
    return new Response(JSON.stringify([workspace]), {
      headers: { "Content-Type": "application/json" },
    });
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
    expect(screen.getByText("ZooKeeper 协调机制")).toBeTruthy();
    expect(screen.queryByText("导图")).toBeNull();
  });
});
