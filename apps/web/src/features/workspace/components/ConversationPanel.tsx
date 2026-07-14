import { Menu, Tabs } from "@ark-ui/solid";
import { BookOpen, FileText, ListChecks, MoreHorizontal, Plus, Send, Zap } from "lucide-solid";
import { For, Show } from "solid-js";
import { Button } from "@/components/ui";
import type { WorkspaceController } from "../createWorkspaceController";

interface ConversationPanelProps {
  controller: WorkspaceController;
  composerRef(element: HTMLTextAreaElement): void;
  claimRef(id: string, element: HTMLButtonElement | undefined): void;
  messageRef(id: string, element: HTMLElement | undefined): void;
  onSessionManage(action: "rename" | "delete", id: string): void;
  onClaim(messageId: string, referenceId: string): void;
}
export function ConversationPanel(props: ConversationPanelProps) {
  const workspace = () => props.controller.activeWorkspace();
  const session = () => props.controller.activeSession();
  const send = (event: SubmitEvent) => {
    event.preventDefault();
    void props.controller.sendMessage();
  };
  return (
    <div class="min-h-0 flex flex-1 flex-col">
      <header class="workspace-conversation-header">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <p class="workspace-eyebrow">当前会话</p>
              <span class="workspace-session-workflow">{session()?.workflowId ?? "blank"}</span>
            </div>
            <h2 class="mt-1 truncate text-lg font-semibold">
              {session()?.title ?? "开始一个新会话"}
            </h2>
            <span class="mt-2 flex items-center text-xs text-slate-500">
              <BookOpen size={14} class="mr-1" />
              引用中 {workspace()?.referencedFileIds.length ?? 0}/
              {workspace()?.files.filter((file) => file.status === "ready").length ?? 0}
            </span>
          </div>
          <Menu.Root>
            <Menu.Trigger
              class="workspace-new-session-button"
              aria-label="新建 Session"
              disabled={workspace()?.sessionStatus === "loading"}
            >
              <Plus size={18} />
              <span>新建 Session</span>
            </Menu.Trigger>
            <Menu.Positioner>
              <Menu.Content class="workspace-session-menu">
                <Menu.Item
                  value="blank"
                  onSelect={() => void props.controller.createSession("blank")}
                >
                  <Plus size={16} />
                  空白对话
                </Menu.Item>
                <Menu.Item
                  value="quiz"
                  onSelect={() => void props.controller.createSession("quiz")}
                >
                  <ListChecks size={16} />
                  生成测验
                </Menu.Item>
                <Menu.Item
                  value="cheatsheet"
                  onSelect={() => void props.controller.createSession("cheatsheet")}
                >
                  <FileText size={16} />
                  重点速览
                </Menu.Item>
                <Menu.Item
                  value="crash-course"
                  onSelect={() => void props.controller.createSession("crash-course")}
                >
                  <Zap size={16} />
                  速通计划
                </Menu.Item>
              </Menu.Content>
            </Menu.Positioner>
          </Menu.Root>
        </div>
        <section class="workspace-session-strip" aria-labelledby="workspace-session-list-heading">
          <h3 id="workspace-session-list-heading" class="sr-only">
            当前工作区会话
          </h3>
          <For each={workspace()?.sessions ?? []}>
            {(item) => (
              <article
                class={`workspace-session-card ${item.id === workspace()?.activeSessionId ? "workspace-session-card-active" : ""}`}
              >
                <button
                  class="workspace-session-card-main"
                  type="button"
                  aria-current={item.id === workspace()?.activeSessionId ? "page" : undefined}
                  disabled={workspace()?.sessionStatus === "loading"}
                  onClick={() => void props.controller.selectSession(item.id)}
                >
                  <strong>{item.title}</strong>
                  <span>
                    {item.messages.length} 条消息 · {item.workflowId}
                  </span>
                </button>
                <Menu.Root>
                  <Menu.Trigger
                    class="workspace-session-card-menu"
                    aria-label={`管理 ${item.title}`}
                  >
                    <MoreHorizontal size={16} />
                  </Menu.Trigger>
                  <Menu.Positioner>
                    <Menu.Content class="workspace-session-menu">
                      <Menu.Item
                        value="rename"
                        onSelect={() => props.onSessionManage("rename", item.id)}
                      >
                        重命名
                      </Menu.Item>
                      <Menu.Item
                        value="delete"
                        onSelect={() => props.onSessionManage("delete", item.id)}
                      >
                        删除
                      </Menu.Item>
                    </Menu.Content>
                  </Menu.Positioner>
                </Menu.Root>
              </article>
            )}
          </For>
        </section>
        <Show when={workspace()?.sessionError}>
          {(error) => <p class="px-3 text-sm text-red-600">{error()}</p>}
        </Show>
      </header>
      <Tabs.Root
        value={props.controller.state.workspaceView}
        onValueChange={(details) =>
          props.controller.setWorkspaceView(details.value as "conversation" | "board" | "map")
        }
        class="min-h-0 flex flex-1 flex-col"
      >
        <Tabs.List class="m-3 grid w-fit grid-cols-3 rounded-lg bg-slate-100 p-1">
          <Tabs.Trigger class="workspace-tab" value="conversation">
            对话
          </Tabs.Trigger>
          <Tabs.Trigger class="workspace-tab" value="board">
            看板
          </Tabs.Trigger>
          <Tabs.Trigger class="workspace-tab" value="map">
            导图
          </Tabs.Trigger>
        </Tabs.List>
        <div class="min-h-0 flex-1 overflow-y-auto p-4 pt-0">
          <Tabs.Content value="conversation" class="space-y-4">
            <Show when={session()}>
              {(current) => (
                <>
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
                              part.type === "text"
                                ? part.text
                                : (() => {
                                    const reference = part.referenceIds
                                      .map((id) =>
                                        message.references?.find((item) => item.id === id),
                                      )
                                      .find(Boolean);
                                    return reference ? (
                                      <>
                                        {part.text}
                                        <button
                                          ref={(element) => props.claimRef(reference.id, element)}
                                          type="button"
                                          class={`workspace-citation ${part.referenceIds.includes(props.controller.state.activeReference?.referenceId ?? "") ? "workspace-citation-active" : ""}`}
                                          aria-label={`查看引用 ${reference.ordinal}：${part.text}`}
                                          aria-pressed={part.referenceIds.includes(
                                            props.controller.state.activeReference?.referenceId ??
                                              "",
                                          )}
                                          onClick={() => props.onClaim(message.id, reference.id)}
                                        >
                                          {reference.ordinal}
                                        </button>
                                      </>
                                    ) : (
                                      part.text
                                    );
                                  })()
                            }
                          </For>
                        </div>
                      </article>
                    )}
                  </For>
                  <Show when={current().responseError}>
                    <p class="text-sm text-red-600">{current().responseError}</p>
                  </Show>
                </>
              )}
            </Show>
          </Tabs.Content>
          <Tabs.Content value="board">
            <p class="workspace-empty">当前工作区暂无看板输出</p>
          </Tabs.Content>
          <Tabs.Content value="map">
            <p class="workspace-empty">当前工作区暂无导图输出</p>
          </Tabs.Content>
        </div>
      </Tabs.Root>
      <Show when={session()}>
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
    </div>
  );
}
