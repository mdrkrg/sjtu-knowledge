import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BoardPanel } from "./BoardPanel";
import { controller, workspace } from "./testHelpers";

afterEach(cleanup);

const cards = [
  {
    id: "card-1",
    workspaceId: "workspace-1",
    content: "First insight",
    position: 0,
    sourceSessionId: "session-1",
    sourceMessageId: "message-1",
    sourceStatus: "idle" as const,
  },
  {
    id: "card-2",
    workspaceId: "workspace-1",
    content: "Second insight",
    position: 1,
    sourceSessionId: "session-1",
    sourceMessageId: "message-2",
    sourceStatus: "idle" as const,
  },
  {
    id: "card-3",
    workspaceId: "workspace-1",
    content: "Third insight",
    position: 2,
    sourceSessionId: "session-1",
    sourceMessageId: "message-3",
    sourceStatus: "idle" as const,
  },
];
const onSourceOpened = () => undefined;

describe("BoardPanel", () => {
  it("renders loading, empty, and recoverable error states", () => {
    const loadCards = vi.fn(async () => true);
    const current = workspace({ cardStatus: "loading", cardError: "Could not load cards" });
    render(() => (
      <BoardPanel controller={controller(current, { loadCards })} onSourceOpened={onSourceOpened} />
    ));

    expect(screen.getByRole("alert").textContent).toContain("Could not load cards");
    expect(screen.getByText("加载卡片中…")).toBeTruthy();
    expect(screen.queryByText("当前工作区暂无卡片")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(loadCards).toHaveBeenCalledOnce();
  });

  it("shows the empty guidance after loading completes", () => {
    render(() => (
      <BoardPanel controller={controller(workspace())} onSourceOpened={onSourceOpened} />
    ));

    expect(screen.getByRole("region", { name: "卡片" })).toBeTruthy();
    expect(screen.getByText("当前工作区暂无卡片")).toBeTruthy();
  });

  it("explains that sourced cards link back to their original text", () => {
    render(() => (
      <BoardPanel controller={controller(workspace({ cards }))} onSourceOpened={onSourceOpened} />
    ));

    expect(screen.getByText("点击卡片可回到原文")).toBeTruthy();
    expect(screen.getByRole("button", { name: "First insight" }).getAttribute("title")).toBe(
      "回到原文",
    );
  });

  it("moves cards with accessible controls and guards the list boundaries", () => {
    const reorderCards = vi.fn(async () => true);
    render(() => (
      <BoardPanel
        controller={controller(workspace({ cards }), { reorderCards })}
        onSourceOpened={onSourceOpened}
      />
    ));

    expect(screen.getByRole("button", { name: "上移 First insight" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(screen.getByRole("button", { name: "下移 Third insight" })).toHaveProperty(
      "disabled",
      true,
    );

    fireEvent.click(screen.getByRole("button", { name: "下移 First insight" }));
    fireEvent.click(screen.getByRole("button", { name: "上移 Third insight" }));

    expect(reorderCards).toHaveBeenNthCalledWith(1, ["card-2", "card-1", "card-3"]);
    expect(reorderCards).toHaveBeenNthCalledWith(2, ["card-1", "card-3", "card-2"]);
  });

  it("disables card changes while saving and hides commands from read-only users", () => {
    const savingController = controller(workspace({ cards, cardStatus: "saving" }));
    const view = render(() => (
      <BoardPanel controller={savingController} onSourceOpened={onSourceOpened} />
    ));

    expect(screen.getByRole("button", { name: "下移 First insight" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(screen.getByText("First insight").closest("article")).toHaveProperty("draggable", false);

    view.unmount();
    render(() => (
      <BoardPanel
        controller={controller(workspace({ cards }), { canWriteWorkspace: () => false })}
        onSourceOpened={onSourceOpened}
      />
    ));
    expect(screen.queryByRole("button", { name: /移动/ })).toBeNull();
    expect(screen.getByText("First insight").closest("article")).toHaveProperty("draggable", false);
  });

  it("reorders a dragged card before or after its drop target", () => {
    const reorderCards = vi.fn(async () => true);
    render(() => (
      <BoardPanel
        controller={controller(workspace({ cards }), { reorderCards })}
        onSourceOpened={onSourceOpened}
      />
    ));
    const articles = screen.getAllByRole("article");
    Object.defineProperty(articles[2], "getBoundingClientRect", {
      configurable: true,
      value: () => ({ top: 100, height: 40 }),
    });
    const transfer = {
      setData: vi.fn(),
      effectAllowed: "none",
    } as unknown as DataTransfer;

    fireEvent.dragStart(articles[0], { dataTransfer: transfer });
    expect(transfer.setData).toHaveBeenCalledWith("text/plain", "card-1");
    const dropAfter = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(dropAfter, "clientY", { value: 130 });
    fireEvent(articles[2], dropAfter);
    expect(reorderCards).toHaveBeenCalledWith(["card-2", "card-3", "card-1"]);

    fireEvent.dragStart(articles[2], { dataTransfer: transfer });
    const dropBefore = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(dropBefore, "clientY", { value: 0 });
    fireEvent(articles[0], dropBefore);
    expect(reorderCards).toHaveBeenLastCalledWith(["card-3", "card-1", "card-2"]);
  });

  it("ignores invalid and read-only drag operations", () => {
    const reorderCards = vi.fn(async () => true);
    const view = render(() => (
      <BoardPanel
        controller={controller(workspace({ cards }), { reorderCards })}
        onSourceOpened={onSourceOpened}
      />
    ));
    const articles = screen.getAllByRole("article");
    fireEvent.dragStart(articles[0]);
    fireEvent.drop(articles[1], { clientY: 0 });
    expect(reorderCards).not.toHaveBeenCalled();
    view.unmount();

    render(() => (
      <BoardPanel
        controller={controller(workspace({ cards }), {
          reorderCards,
          canWriteWorkspace: () => false,
        })}
        onSourceOpened={onSourceOpened}
      />
    ));
    const readOnlyCards = screen.getAllByRole("article");
    fireEvent.dragOver(readOnlyCards[1]);
    fireEvent.drop(readOnlyCards[1]);
    expect(reorderCards).not.toHaveBeenCalled();
  });
});
