import { Dialog } from "@ark-ui/solid";
import { createEffect, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { Button } from "@/components/ui";
import { GitFork, LoaderCircle, MoreHorizontal, Plus, Send } from "@/lib/lucide";
import { workflowLabel } from "../labels";
import type { CitationPoint } from "../model";
import type { WorkspaceController } from "../workspaceControllerTypes";
import { AssistantMessageContent } from "./AssistantMessageContent";

interface ConversationPanelProps {
  controller: WorkspaceController;
  composerRef(element: HTMLTextAreaElement): void;
  claimRef(id: string, element: HTMLButtonElement | undefined): void;
  messageRef(id: string, element: HTMLElement | undefined): void;
  onClaim(messageId: string, citation: CitationPoint): void;
  onCardCreated(): void;
}
export function ConversationPanel(props: ConversationPanelProps) {
  const workspace = () => props.controller.activeWorkspace();
  const session = () => props.controller.activeSession();
  let messageScroller: HTMLDivElement | undefined;
  let composer: HTMLTextAreaElement | undefined;
  const [openMessageMenuId, setOpenMessageMenuId] = createSignal<string | null>(null);
  const [pendingFork, setPendingFork] = createSignal<{
    sessionId: string;
    messageId: string;
  } | null>(null);
  const forkFrom = async (sessionId: string, messageId: string) => {
    const result = await props.controller.forkSession(sessionId, messageId);
    if (result.status === "success") queueMicrotask(() => composer?.focus());
  };
  const requestFork = (sessionId: string, messageId: string, role: "user" | "assistant") => {
    if (role === "user" && session()?.draft.trim()) {
      setPendingFork({ sessionId, messageId });
      return;
    }
    void forkFrom(sessionId, messageId);
  };
  let followedSessionId: string | undefined;
  let followLatest = true;
  const scrollAfterEnhancement = (sessionId: string) => {
    queueMicrotask(() => {
      if (followLatest && session()?.id === sessionId && messageScroller) {
        messageScroller.scrollTop = messageScroller.scrollHeight;
      }
    });
  };
  createEffect(() => {
    const current = session();
    const lastMessage = current?.messages.at(-1);
    const revision = `${current?.responseStatus ?? ""}:${lastMessage?.id ?? ""}:$${
      lastMessage?.deliveryState ?? ""
    }:$${
      lastMessage?.content.reduce(
        (value, part) =>
          value +
          part.text.length +
          (part.type === "claim" ? part.citations.length + part.referenceIds.length : 0),
        0,
      ) ?? 0
    }`;
    if (current?.id !== followedSessionId) {
      followedSessionId = current?.id;
      followLatest = true;
    }
    queueMicrotask(() => {
      if (revision && followLatest && messageScroller)
        messageScroller.scrollTop = messageScroller.scrollHeight;
    });
  });
  const send = (event: SubmitEvent) => {
    event.preventDefault();
    void props.controller.sendMessage();
  };
  type CardSelection = {
    content: string;
    sessionId: string;
    messageId: string;
    x: number;
    y: number;
  };
  const [selection, setSelection] = createSignal<CardSelection | null>(null);
  const [cardSource, setCardSource] = createSignal<CardSelection | null>(null);
  const [cardEditorOpen, setCardEditorOpen] = createSignal(false);
  const [cardContent, setCardContent] = createSignal("");
  const [cardSaving, setCardSaving] = createSignal(false);
  const selectText = (bubble: HTMLElement) => {
    const value = window.getSelection();
    if (!value || value.isCollapsed || value.rangeCount !== 1) return setSelection(null);
    const range = value.getRangeAt(0);
    if (!bubble.contains(range.startContainer) || !bubble.contains(range.endContainer))
      return setSelection(null);
    const messageId = bubble.dataset.messageId;
    const sessionId = bubble.dataset.sessionId;
    if (!messageId || !sessionId || bubble.dataset.selectable !== "true") return setSelection(null);
    const fragment = range.cloneContents();
    for (const element of fragment.querySelectorAll(".workspace-citation, [role='status']"))
      element.remove();
    for (const element of fragment.querySelectorAll("th, td"))
      element.after(document.createTextNode("\t"));
    for (const element of fragment.querySelectorAll(
      "address, article, aside, blockquote, br, div, dl, fieldset, figcaption, figure, footer, form, h1, h2, h3, h4, h5, h6, header, hr, li, main, nav, ol, p, pre, section, table, tr, ul",
    ))
      element.after(document.createTextNode("\n"));
    const content =
      fragment.textContent
        ?.replaceAll("\u00a0", " ")
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n[ \t]+/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim() ?? "";
    if (!content || Array.from(content).length > 5000) return setSelection(null);
    const rect = range.getBoundingClientRect();
    setSelection({
      content,
      sessionId,
      messageId,
      x: Math.max(8, Math.min(innerWidth - 96, rect.right)),
      y: Math.max(8, Math.min(innerHeight - 40, rect.bottom + 6)),
    });
  };
  const dismissSelection = () => setSelection(null);
  const dismissMessageMenuOutside = (event: PointerEvent) => {
    const target = event.target;
    if (target instanceof Node && !target.parentElement?.closest(".workspace-message-menu"))
      setOpenMessageMenuId(null);
  };
  onMount(() => {
    const captureSelection = () => {
      const value = window.getSelection();
      if (!value || value.isCollapsed) return dismissSelection();
      const anchor = value.anchorNode;
      const bubble =
        anchor instanceof Element
          ? anchor.closest(".workspace-bubble")
          : anchor?.parentElement?.closest(".workspace-bubble");
      if (bubble instanceof HTMLElement) selectText(bubble);
      else dismissSelection();
    };
    const selectionChange = () => captureSelection();
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      dismissSelection();
      setOpenMessageMenuId(null);
    };
    window.addEventListener("selectionchange", selectionChange);
    window.addEventListener("mouseup", captureSelection);
    window.addEventListener("keydown", dismissOnEscape);
    window.addEventListener("pointerdown", dismissMessageMenuOutside);
    onCleanup(() => {
      window.removeEventListener("selectionchange", selectionChange);
      window.removeEventListener("mouseup", captureSelection);
      window.removeEventListener("keydown", dismissOnEscape);
      window.removeEventListener("pointerdown", dismissMessageMenuOutside);
    });
  });
  return (
    <div class="min-h-0 flex flex-1 flex-col" onScroll={dismissSelection}>
      <header class="workspace-conversation-header">
        <div class="workspace-conversation-title">
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <p class="workspace-eyebrow">当前会话</p>
              <span class="workspace-session-workflow">
                {workflowLabel(session()?.workflowId ?? "blank")}
              </span>
            </div>
            <h2 class="mt-1 truncate text-lg font-semibold">
              {session()?.title ?? "开始一个新会话"}
            </h2>
          </div>
          <Show when={props.controller.canUseSessions()}>
            <Button
              disabled={!workspace() || workspace()?.sessionStatus === "loading"}
              aria-label="新建会话"
              onClick={() => props.controller.activateTemporarySession()}
            >
              <Plus size={16} aria-hidden="true" />
              新建会话
            </Button>
          </Show>
        </div>
        <Show when={workspace()?.sessionError}>
          {(error) => (
            <p class="workspace-session-error" role="alert">
              {error()}
            </p>
          )}
        </Show>
      </header>
      <div
        ref={messageScroller}
        class="min-h-0 flex-1 overflow-y-auto p-4 pt-0"
        onScroll={(event) => {
          dismissSelection();
          const element = event.currentTarget;
          followLatest = element.scrollHeight - element.scrollTop - element.clientHeight <= 48;
        }}
      >
        <Show when={session()}>
          {(current) => (
            <>
              <div class="workspace-message-list">
                <For each={current().messages}>
                  {(message) => {
                    const messageText = () => message.content.map((part) => part.text).join("");
                    const canFork = () =>
                      message.deliveryState === "complete" &&
                      current().responseStatus !== "responding" &&
                      !current().activeTurn;
                    return (
                      <article
                        ref={(element) => props.messageRef(message.id, element)}
                        class={`flex ${message.role === "user" ? "justify-end" : "gap-3"} ${
                          openMessageMenuId() === message.id ? "workspace-message-menu-open" : ""
                        }`}
                      >
                        <Show when={message.role === "assistant"}>
                          <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-xs font-semibold text-white">
                            A
                          </div>
                        </Show>
                        <div class="workspace-message-with-actions">
                          <div
                            class={`workspace-bubble ${message.role === "user" ? "workspace-user-bubble" : "workspace-assistant-bubble"}`}
                            data-session-id={current().id}
                            data-message-id={message.id}
                            data-selectable={
                              message.deliveryState === "complete" ? "true" : "false"
                            }
                          >
                            <Show
                              when={message.role === "assistant"}
                              fallback={<span>{messageText()}</span>}
                            >
                              <AssistantMessageContent
                                message={message}
                                activeCitationKey={
                                  message.id === props.controller.state.activeReference?.messageId
                                    ? props.controller.state.activeReference?.citation.key
                                    : undefined
                                }
                                claimRef={(key, element) =>
                                  props.claimRef(`${message.id}:${key}`, element)
                                }
                                onClaim={(citation) => props.onClaim(message.id, citation)}
                                onEnhanced={() => scrollAfterEnhancement(current().id)}
                              />
                              <Show when={message.citationStatus === "degraded"}>
                                <p class="mt-2 text-xs text-amber-700" role="status">
                                  {message.citationDiagnostics?.missingCitationCount
                                    ? "未生成可验证引用，请核对原始资料。"
                                    : "部分引用无法对应，已保留可验证的引用。"}
                                </p>
                              </Show>
                              <Show
                                when={
                                  message.citationStatus === "complete" &&
                                  message.citationDiagnostics?.noLocatableUnits === true
                                }
                              >
                                <p class="mt-2 text-xs text-slate-500" role="status">
                                  本次回答未能定位原文引用。
                                </p>
                              </Show>
                            </Show>
                          </div>
                          <Show when={canFork()}>
                            <div class="workspace-message-menu">
                              <button
                                type="button"
                                class="workspace-message-menu-trigger"
                                aria-label={`消息操作 ${messageText()}`}
                                aria-expanded={openMessageMenuId() === message.id}
                                onClick={() =>
                                  setOpenMessageMenuId((current) =>
                                    current === message.id ? null : message.id,
                                  )
                                }
                              >
                                <MoreHorizontal size={16} aria-hidden="true" />
                              </button>
                              <Show when={openMessageMenuId() === message.id}>
                                <div class="workspace-session-menu" role="menu">
                                  <button
                                    type="button"
                                    role="menuitem"
                                    aria-label={`Fork ${messageText()}`}
                                    onClick={() => {
                                      setOpenMessageMenuId(null);
                                      requestFork(current().id, message.id, message.role);
                                    }}
                                  >
                                    <GitFork size={16} aria-hidden="true" />
                                    Fork
                                  </button>
                                </div>
                              </Show>
                            </div>
                          </Show>
                        </div>
                      </article>
                    );
                  }}
                </For>
              </div>
              <Show when={current().responseError}>
                <p class="text-sm text-red-600">{current().responseError}</p>
              </Show>
            </>
          )}
        </Show>
      </div>
      <Show
        when={
          props.controller.canUseSessions() && (session() || workspace()?.temporarySessionActive)
        }
      >
        <form class="border-t border-slate-200 p-3" onSubmit={send}>
          <div class="flex items-end gap-3">
            <textarea
              ref={(element) => {
                composer = element;
                props.composerRef(element);
              }}
              rows="3"
              class="workspace-input min-h-20 flex-1 resize-none"
              aria-label="消息内容"
              value={session()?.draft ?? workspace()?.temporaryDraft ?? ""}
              placeholder="输入消息"
              onInput={(event) => props.controller.setDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void props.controller.sendMessage();
                }
              }}
            />
            <Button
              variant="solid"
              type="submit"
              class="workspace-send-button"
              aria-label={session()?.responseStatus === "responding" ? "回复中" : "发送"}
              title={session()?.responseStatus === "responding" ? "回复中" : "发送"}
              disabled={
                !(session()?.draft ?? workspace()?.temporaryDraft ?? "").trim() ||
                session()?.responseStatus === "responding" ||
                workspace()?.sessionStatus === "loading"
              }
            >
              <Show
                when={session()?.responseStatus === "responding"}
                fallback={<Send size={16} aria-hidden="true" />}
              >
                <LoaderCircle class="workspace-send-spinner" size={16} aria-hidden="true" />
              </Show>
            </Button>
          </div>
        </form>
      </Show>
      <Show when={selection()}>
        {(current) => (
          <Portal>
            <button
              class="workspace-selection-card-button"
              type="button"
              style={{ position: "fixed", left: `${current().x}px`, top: `${current().y}px` }}
              onMouseDown={(event) => event.preventDefault()}
              onClick={async () => {
                setCardSource(current());
                setCardContent(current().content);
                setCardEditorOpen(true);
              }}
            >
              创建卡片
            </button>
          </Portal>
        )}
      </Show>
      <Dialog.Root
        open={Boolean(pendingFork())}
        lazyMount
        unmountOnExit
        onOpenChange={(details) => !details.open && setPendingFork(null)}
      >
        <Portal>
          <Dialog.Backdrop class="workspace-drawer-backdrop" />
          <Dialog.Positioner class="workspace-dialog-positioner">
            <Dialog.Content class="workspace-dialog">
              <Dialog.Title>覆盖当前输入？</Dialog.Title>
              <p>Fork 后，所选用户消息将替换当前输入内容，此操作无法撤销。</p>
              <div class="workspace-dialog-actions">
                <Dialog.CloseTrigger type="button">取消</Dialog.CloseTrigger>
                <Button
                  type="button"
                  variant="solid"
                  class="workspace-dialog-confirm"
                  onClick={() => {
                    const target = pendingFork();
                    if (!target) return;
                    setPendingFork(null);
                    void forkFrom(target.sessionId, target.messageId);
                  }}
                >
                  覆盖并 Fork
                </Button>
              </div>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>
      <Dialog.Root
        open={cardEditorOpen()}
        lazyMount
        unmountOnExit
        onOpenChange={(details) => {
          if (!cardSaving()) {
            setCardEditorOpen(details.open);
            if (!details.open) setCardSource(null);
          }
        }}
      >
        <Portal>
          <Dialog.Backdrop class="workspace-drawer-backdrop" />
          <Dialog.Positioner class="workspace-dialog-positioner">
            <Dialog.Content class="workspace-dialog">
              <Dialog.Title>创建卡片</Dialog.Title>
              <label class="workspace-card-editor-label">
                卡片内容
                <textarea
                  class="workspace-input workspace-card-editor"
                  value={cardContent()}
                  onInput={(event) => setCardContent(event.currentTarget.value)}
                />
              </label>
              <div class="workspace-dialog-actions">
                <Dialog.CloseTrigger type="button" disabled={cardSaving()}>
                  取消
                </Dialog.CloseTrigger>
                <Button
                  type="button"
                  variant="solid"
                  loading={cardSaving()}
                  disabled={!cardContent().trim() || cardSaving()}
                  onClick={async () => {
                    const current = cardSource();
                    if (!current) return;
                    setCardSaving(true);
                    const id = await props.controller.createCardFromSelection(
                      cardContent(),
                      current.sessionId,
                      current.messageId,
                    );
                    setCardSaving(false);
                    if (!id) return;
                    setCardEditorOpen(false);
                    setCardSource(null);
                    setSelection(null);
                    props.onCardCreated();
                    const selected = window.getSelection();
                    if (typeof selected?.removeAllRanges === "function") selected.removeAllRanges();
                  }}
                >
                  保存
                </Button>
              </div>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>
    </div>
  );
}
