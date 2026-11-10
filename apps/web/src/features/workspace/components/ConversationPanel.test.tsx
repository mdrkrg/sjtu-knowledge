import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConversationPanel } from "./ConversationPanel";
import { controller, session, workspace } from "./testHelpers";

afterEach(cleanup);

describe("ConversationPanel", () => {
  it("renders messages, errors, and forwards composer commands", () => {
    const currentSession = session({
      draft: "Explain this",
      responseError: "The response stopped",
      messages: [
        {
          id: "user-message",
          role: "user",
          deliveryState: "complete",
          content: [{ type: "text", text: "What is retrieval?" }],
        },
        {
          id: "assistant-message",
          role: "assistant",
          deliveryState: "complete",
          citationStatus: "degraded",
          content: [{ type: "text", text: "It finds relevant material." }],
        },
      ],
    });
    const setDraft = vi.fn();
    const sendMessage = vi.fn(async () => true);
    const messageRef = vi.fn();
    render(() => (
      <ConversationPanel
        controller={controller(
          workspace({ sessions: [currentSession], activeSessionId: currentSession.id }),
          { setDraft, sendMessage },
        )}
        composerRef={vi.fn()}
        claimRef={vi.fn()}
        messageRef={messageRef}
        onClaim={vi.fn()}
        onCardCreated={vi.fn()}
      />
    ));

    expect(screen.getByRole("heading", { name: "Planning session" })).toBeTruthy();
    expect(screen.getByText("What is retrieval?")).toBeTruthy();
    expect(screen.getByText("It finds relevant material.")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("部分引用无法对应");
    expect(screen.getByText("The response stopped")).toBeTruthy();
    expect(messageRef).toHaveBeenCalledWith("user-message", expect.any(HTMLElement));

    const composer = screen.getByRole("textbox", { name: "消息内容" });
    fireEvent.input(composer, { target: { value: "Changed draft" } });
    expect(setDraft).toHaveBeenCalledWith("Changed draft");
    fireEvent.keyDown(composer, { key: "Enter", shiftKey: false });
    expect(sendMessage).toHaveBeenCalledOnce();
    const form = composer.closest("form");
    if (!form) throw new Error("Expected composer form");
    fireEvent.submit(form);
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  it("offers Fork only for stable messages and forwards the exact branch point", async () => {
    const forkSession = vi.fn(async () => ({ status: "success" as const, sessionId: "fork" }));
    const currentSession = session({
      messages: [
        {
          id: "user-message",
          role: "user",
          deliveryState: "complete",
          content: [{ type: "text", text: "Revise me" }],
        },
        {
          id: "assistant-message",
          role: "assistant",
          deliveryState: "complete",
          content: [{ type: "text", text: "Stable answer" }],
        },
        {
          id: "streaming-message",
          role: "assistant",
          deliveryState: "streaming",
          content: [{ type: "text", text: "Partial answer" }],
        },
      ],
    });
    render(() => (
      <ConversationPanel
        controller={controller(
          workspace({ sessions: [currentSession], activeSessionId: currentSession.id }),
          { forkSession },
        )}
        composerRef={vi.fn()}
        claimRef={vi.fn()}
        messageRef={vi.fn()}
        onClaim={vi.fn()}
        onCardCreated={vi.fn()}
      />
    ));

    const triggers = screen.getAllByRole("button", { name: /消息操作/ });
    expect(triggers).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "消息操作 Partial answer" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "消息操作 Revise me" }));
    const forkItem = await screen.findByRole("menuitem", { name: "Fork Revise me" });
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menuitem", { name: "Fork Revise me" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "消息操作 Revise me" }));
    const reopenedForkItem = await screen.findByRole("menuitem", { name: "Fork Revise me" });
    fireEvent.click(reopenedForkItem);
    expect(forkItem).not.toBe(reopenedForkItem);
    await waitFor(() => expect(forkSession).toHaveBeenCalledWith("session-1", "user-message"));
  });

  it("confirms before replacing a non-empty draft when forking a user message", async () => {
    const forkSession = vi.fn(async () => ({ status: "success" as const, sessionId: "fork" }));
    const currentSession = session({
      draft: "Keep this draft",
      messages: [
        {
          id: "user-message",
          role: "user",
          deliveryState: "complete",
          content: [{ type: "text", text: "Revise me" }],
        },
        {
          id: "assistant-message",
          role: "assistant",
          deliveryState: "complete",
          content: [{ type: "text", text: "Stable answer" }],
        },
      ],
    });
    render(() => (
      <ConversationPanel
        controller={controller(
          workspace({ sessions: [currentSession], activeSessionId: currentSession.id }),
          { forkSession },
        )}
        composerRef={vi.fn()}
        claimRef={vi.fn()}
        messageRef={vi.fn()}
        onClaim={vi.fn()}
        onCardCreated={vi.fn()}
      />
    ));

    fireEvent.click(screen.getByRole("button", { name: "消息操作 Revise me" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Fork Revise me" }));
    expect(await screen.findByRole("dialog", { name: "覆盖当前输入？" })).toBeTruthy();
    expect(screen.getByText(/所选用户消息将替换当前输入内容/)).toBeTruthy();
    expect(forkSession).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "覆盖当前输入？" })).toBeNull(),
    );
    expect(forkSession).not.toHaveBeenCalled();
    expect((screen.getByRole("textbox", { name: "消息内容" }) as HTMLTextAreaElement).value).toBe(
      "Keep this draft",
    );

    fireEvent.click(screen.getByRole("button", { name: "消息操作 Revise me" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Fork Revise me" }));
    fireEvent.click(await screen.findByRole("button", { name: "覆盖并 Fork" }));
    await waitFor(() => expect(forkSession).toHaveBeenCalledWith("session-1", "user-message"));
  });

  it("distinguishes a completely missing citation from malformed citation tags", () => {
    const currentSession = session({
      messages: [
        {
          id: "assistant-message",
          role: "assistant",
          deliveryState: "complete",
          citationStatus: "degraded",
          citationDiagnostics: {
            malformedTagCount: 0,
            unknownIdCount: 0,
            duplicateIdCount: 0,
            unboundTagCount: 0,
            missingCitationCount: 1,
          },
          content: [{ type: "text", text: "Answer without citations." }],
        },
      ],
    });
    render(() => (
      <ConversationPanel
        controller={controller(
          workspace({ sessions: [currentSession], activeSessionId: currentSession.id }),
        )}
        composerRef={vi.fn()}
        claimRef={vi.fn()}
        messageRef={vi.fn()}
        onClaim={vi.fn()}
        onCardCreated={vi.fn()}
      />
    ));

    expect(screen.getByRole("status").textContent).toContain("未生成可验证引用");
  });

  it("shows a neutral hint when no citation was locatable", () => {
    const currentSession = session({
      messages: [
        {
          id: "assistant-message",
          role: "assistant",
          deliveryState: "complete",
          citationStatus: "complete",
          citationDiagnostics: {
            malformedTagCount: 0,
            unknownIdCount: 0,
            duplicateIdCount: 0,
            unboundTagCount: 0,
            missingCitationCount: 0,
            noLocatableUnits: true,
          },
          content: [{ type: "text", text: "Answer without locatable sources." }],
        },
      ],
    });
    render(() => (
      <ConversationPanel
        controller={controller(
          workspace({ sessions: [currentSession], activeSessionId: currentSession.id }),
        )}
        composerRef={vi.fn()}
        claimRef={vi.fn()}
        messageRef={vi.fn()}
        onClaim={vi.fn()}
        onCardCreated={vi.fn()}
      />
    ));

    expect(screen.getByRole("status").textContent).toContain("本次回答未能定位原文引用");
  });

  it("creates a session, exposes workspace errors, and disables unavailable commands", () => {
    const createSession = vi.fn(async () => "new-session");
    const currentSession = session({ draft: "   ", responseStatus: "responding" });
    render(() => (
      <ConversationPanel
        controller={controller(
          workspace({
            sessions: [currentSession],
            activeSessionId: currentSession.id,
            sessionStatus: "loading",
            sessionError: "Could not refresh sessions",
          }),
          { createSession },
        )}
        composerRef={vi.fn()}
        claimRef={vi.fn()}
        messageRef={vi.fn()}
        onClaim={vi.fn()}
        onCardCreated={vi.fn()}
      />
    ));

    expect(screen.getByRole("alert").textContent).toBe("Could not refresh sessions");
    expect(screen.getByRole("button", { name: "新建会话" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "回复中" })).toHaveProperty("disabled", true);
  });

  it("hides session-only controls for users without session permission", () => {
    render(() => (
      <ConversationPanel
        controller={controller(workspace(), { canUseSessions: () => false })}
        composerRef={vi.fn()}
        claimRef={vi.fn()}
        messageRef={vi.fn()}
        onClaim={vi.fn()}
        onCardCreated={vi.fn()}
      />
    ));

    expect(screen.getByRole("heading", { name: "开始一个新会话" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "新建会话" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "消息内容" })).toBeNull();
  });
});
