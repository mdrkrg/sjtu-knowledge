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
const scrollIntoView = vi.fn();
Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
  writable: true,
  value: scrollIntoView,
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
    {
      id: "zookeeper-1-introduction",
      heading: "1 Introduction",
      level: 2,
      markdown: "## 1 Introduction\nConfiguration and locks need coordination.",
    },
  ],
};
const chatResponse = {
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
  parts: [
    { type: "text", text: "Answer: " },
    { type: "claim", text: "ZooKeeper coordinates systems.", reference_ids: ["ref-1"] },
  ],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  scrollIntoView.mockClear();
});

describe("WorkspacePage", () => {
  it("renders citation footnotes and scrolls to the highlighted evidence sentence", async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL) =>
        new Response(
          JSON.stringify(
            (input as Request).url.includes("/documents/") ? documentResponse : chatResponse,
          ),
          { headers: { "Content-Type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    fireEvent.input(screen.getByRole("textbox", { name: "消息内容" }), {
      target: { value: "What is ZooKeeper?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    const citation = await screen.findByRole("button", {
      name: "查看引用 1：ZooKeeper coordinates systems.",
    });
    expect(citation.textContent).toBe("1");
    fireEvent.click(citation);
    await waitFor(() => expect(screen.getByRole("heading", { name: "Abstract" })).toBeTruthy());
    const source = screen.getByRole("heading", { name: "Abstract" }).closest("article");
    const highlightedSentence = source?.querySelector("mark");
    expect(source?.classList).toContain("workspace-highlight");
    expect(highlightedSentence?.textContent).toBe("ZooKeeper coordinates systems.");
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: "center", behavior: "smooth" });
    expect(scrollIntoView.mock.instances.at(-1)).toBe(highlightedSentence);
  });

  it("sends backend chat answers as marked claims", async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL) =>
        new Response(
          JSON.stringify(
            (input as Request).url.includes("/documents/") ? documentResponse : chatResponse,
          ),
          { headers: { "Content-Type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(() => (
      <Router>
        <Route path="/" component={WorkspacePage} />
      </Router>
    ));
    fireEvent.input(screen.getByRole("textbox", { name: "消息内容" }), {
      target: { value: "What is ZooKeeper?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "查看引用 1：ZooKeeper coordinates systems." }),
      ).toBeTruthy(),
    );
  });
});
