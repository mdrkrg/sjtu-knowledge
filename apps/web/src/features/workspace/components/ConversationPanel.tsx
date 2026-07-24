import { Send } from "lucide-solid";
import { createEffect, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { Button } from "@/components/ui";
import type { WorkspaceController } from "../createWorkspaceController";
import type { CitationPoint } from "../model";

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
  let followedSessionId: string | undefined;
  let followLatest = true;
  createEffect(() => {
    const current = session();
    const lastMessage = current?.messages.at(-1);
    const revision = `${current?.responseStatus ?? ""}:${lastMessage?.id ?? ""}:${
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
  const [selection, setSelection] = createSignal<{ content: string; x: number; y: number } | null>(
    null,
  );
  const selectText = (bubble: HTMLElement) => {
    const value = window.getSelection();
    if (!value || value.isCollapsed || value.rangeCount !== 1) return setSelection(null);
    const range = value.getRangeAt(0);
    if (!bubble.contains(range.startContainer) || !bubble.contains(range.endContainer))
      return setSelection(null);
    const fragment = range.cloneContents();
    for (const citation of fragment.querySelectorAll(".workspace-citation")) citation.remove();
    const content = fragment.textContent?.trim() ?? "";
    if (!content || Array.from(content).length > 5000) return setSelection(null);
    const rect = range.getBoundingClientRect();
    setSelection({
      content,
      x: Math.max(8, Math.min(innerWidth - 96, rect.right)),
      y: Math.max(8, Math.min(innerHeight - 40, rect.bottom + 6)),
    });
  };
  const dismissSelection = () => setSelection(null);
  onMount(() => {
    const selectionChange = () => {
      if (window.getSelection()?.isCollapsed) dismissSelection();
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismissSelection();
    };
    const captureSelection = () => {
      const anchor = window.getSelection()?.anchorNode;
      const bubble =
        anchor instanceof Element
          ? anchor.closest(".workspace-assistant-bubble")
          : anchor?.parentElement?.closest(".workspace-assistant-bubble");
      if (bubble instanceof HTMLElement) selectText(bubble);
    };
    window.addEventListener("selectionchange", selectionChange);
    window.addEventListener("mouseup", captureSelection);
    window.addEventListener("keydown", dismissOnEscape);
    onCleanup(() => {
      window.removeEventListener("selectionchange", selectionChange);
      window.removeEventListener("mouseup", captureSelection);
      window.removeEventListener("keydown", dismissOnEscape);
    });
  });
  return (
    <div class="min-h-0 flex flex-1 flex-col" onScroll={dismissSelection}>
      <header class="workspace-conversation-header">
        <div class="min-w-0">
          <div class="flex items-center gap-2">
            <p class="workspace-eyebrow">当前会话</p>
            <span class="workspace-session-workflow">{session()?.workflowId ?? "blank"}</span>
          </div>
          <h2 class="mt-1 truncate text-lg font-semibold">
            {session()?.title ?? "开始一个新会话"}
          </h2>
        </div>
        <Show when={workspace()?.sessionError}>
          {(error) => <p class="mt-3 text-sm text-red-600">{error()}</p>}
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
                  {(message) => (
                    <article
                      ref={(element) => props.messageRef(message.id, element)}
                      class={`flex ${message.role === "user" ? "justify-end" : "gap-3"}`}
                    >
                      <Show when={message.role === "assistant"}>
                        <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-xs font-semibold text-white">
                          A
                        </div>
                      </Show>
                      <div
                        class={`workspace-bubble ${message.role === "user" ? "workspace-user-bubble" : "workspace-assistant-bubble"}`}
                      >
                        <For each={message.content}>
                          {(part) =>
                            part.type === "text" ? (
                              <span>{part.text}</span>
                            ) : (
                              (() => (
                                <>
                                  <span>{part.text}</span>
                                  <For each={part.citations}>
                                    {(citation) => {
                                      const active = () =>
                                        citation.key ===
                                          props.controller.state.activeReference?.citation.key &&
                                        message.id ===
                                          props.controller.state.activeReference?.messageId;
                                      const sentenceLabel =
                                        citation.referenceIds.length > 1
                                          ? `，${citation.referenceIds.length}句证据`
                                          : "";
                                      return (
                                        <button
                                          ref={(element) =>
                                            props.claimRef(`${message.id}:${citation.key}`, element)
                                          }
                                          type="button"
                                          class={`workspace-citation select-none ${active() ? "workspace-citation-active" : ""}`}
                                          aria-label={`查看引用 ${citation.ordinal}：${part.text}${sentenceLabel}`}
                                          aria-pressed={active()}
                                          onClick={() => props.onClaim(message.id, citation)}
                                        >
                                          {citation.ordinal}
                                        </button>
                                      );
                                    }}
                                  </For>
                                </>
                              ))()
                            )
                          }
                        </For>
                      </div>
                    </article>
                  )}
                </For>
              </div>
              <Show when={current().responseError}>
                <p class="text-sm text-red-600">{current().responseError}</p>
              </Show>
            </>
          )}
        </Show>
      </div>
      <Show when={props.controller.canWriteWorkspace() && session()}>
        {(current) => (
          <form class="border-t border-slate-200 p-3" onSubmit={send}>
            <div class="flex items-end gap-3">
              <textarea
                ref={props.composerRef}
                rows="3"
                class="workspace-input min-h-20 flex-1 resize-none"
                aria-label="消息内容"
                value={current().draft}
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
                disabled={
                  !current().draft.trim() ||
                  current().responseStatus === "responding" ||
                  workspace()?.sessionStatus === "loading"
                }
              >
                <Send size={16} />
                {current().responseStatus === "responding" ? "回复中" : "发送"}
              </Button>
            </div>
          </form>
        )}
      </Show>
      <Show when={props.controller.canWriteWorkspace() && selection()}>
        {(current) => (
          <Portal>
            <button
              class="workspace-selection-card-button"
              type="button"
              style={{ position: "fixed", left: `${current().x}px`, top: `${current().y}px` }}
              onClick={async () => {
                if (await props.controller.createCardFromSelection(current().content)) {
                  setSelection(null);
                  props.onCardCreated();
                }
              }}
            >
              生成卡片
            </button>
          </Portal>
        )}
      </Show>
    </div>
  );
}
