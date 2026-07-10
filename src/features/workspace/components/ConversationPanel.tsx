import { Menu, Tabs } from "@ark-ui/solid";
import { For, Show } from "solid-js";
import { BookOpen, FileText, ListChecks, Plus, Send, Zap } from "lucide-solid";
import { Button } from "@/components/ui";
import type { WorkspaceController } from "../createWorkspaceController";

interface ConversationPanelProps {
  controller: WorkspaceController;
  composerRef(element: HTMLTextAreaElement): void;
  citationRef(id: string, element: HTMLButtonElement): void;
  messageRef(id: string, element: HTMLElement): void;
  onCitation(messageId: string, referenceId: string): void;
}

export function ConversationPanel(props: ConversationPanelProps) {
  const workspace = () => props.controller.activeWorkspace();
  const session = () => props.controller.activeSession();
  const send = (event: SubmitEvent) => {
    event.preventDefault();
    props.controller.sendMessage();
  };
  return (
    <div class="min-h-0 flex flex-1 flex-col">
      <header class="border-b border-slate-200 p-4">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <p class="workspace-eyebrow">当前会话</p>
            <h2 class="mt-1 truncate text-lg font-semibold">
              {session()?.title ?? "开始一个新会话"}
            </h2>
          </div>
          <div class="flex shrink-0 flex-wrap justify-end gap-2">
            <Show when={session()}>
              {(item) => (
                <span class="workspace-status">
                  {item().workflowId === "blank"
                    ? "普通对话"
                    : item().workflowId === "quiz"
                      ? "测验生成"
                      : item().workflowId === "cheatsheet"
                        ? "重点速览"
                        : "速通计划"}
                </span>
              )}
            </Show>
            <Menu.Root>
              <Menu.Trigger class="workspace-new-session-trigger" aria-label="新建会话">
                <Plus size={18} />
              </Menu.Trigger>
              <Menu.Positioner>
                <Menu.Content class="workspace-session-menu">
                  <Menu.Item value="blank" onSelect={() => props.controller.createSession("blank")}>
                    <Plus size={16} />
                    新会话
                  </Menu.Item>
                  <Menu.Item value="quiz" onSelect={() => props.controller.createSession("quiz")}>
                    <ListChecks size={16} />
                    生成测验
                  </Menu.Item>
                  <Menu.Item
                    value="cheatsheet"
                    onSelect={() => props.controller.createSession("cheatsheet")}
                  >
                    <FileText size={16} />
                    重点速览
                  </Menu.Item>
                  <Menu.Item
                    value="crash-course"
                    onSelect={() => props.controller.createSession("crash-course")}
                  >
                    <Zap size={16} />
                    速通计划
                  </Menu.Item>
                </Menu.Content>
              </Menu.Positioner>
            </Menu.Root>
          </div>
        </div>
        <div class="mt-3 flex flex-wrap gap-2">
          <span class="flex items-center text-xs text-slate-500">
            <BookOpen size={14} class="mr-1" />
            引用中 {workspace()?.referencedFileIds.length ?? 0}/
            {workspace()?.files.filter((file) => file.status === "ready").length ?? 0}
          </span>
        </div>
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
            <Show
              when={session()}
              fallback={
                <div class="workspace-empty">
                  <h3>开始一个新会话</h3>
                  <Button
                    variant="solid"
                    class="workspace-action-primary"
                    onClick={() => props.controller.createSession("blank")}
                  >
                    <Plus size={16} />
                    新建会话
                  </Button>
                </div>
              }
            >
              {(current) => (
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
                          {(part) => {
                            if (part.type === "text") return part.text;
                            const reference = message.references?.find(
                              (item) => item.id === part.referenceId,
                            );
                            const file = workspace()?.files.find(
                              (item) => item.id === reference?.fileId,
                            );
                            return reference && file ? (
                              <button
                                ref={(element) => props.citationRef(reference.id, element)}
                                type="button"
                                class={`workspace-citation ${props.controller.state.activeReference?.referenceId === reference.id ? "workspace-citation-active" : ""}`}
                                aria-label={`打开引用 ${reference.ordinal}：${file.name}`}
                                aria-pressed={
                                  props.controller.state.activeReference?.referenceId ===
                                  reference.id
                                }
                                onClick={() => props.onCitation(message.id, reference.id)}
                              >
                                {reference.ordinal}
                              </button>
                            ) : (
                              <span class="text-slate-500">[引用不可用]</span>
                            );
                          }}
                        </For>
                      </div>
                    </article>
                  )}
                </For>
              )}
            </Show>
          </Tabs.Content>
          <Tabs.Content value="board">
            <Show
              when={workspace()?.boardColumns.length}
              fallback={<p class="workspace-empty">当前工作区暂无看板输出</p>}
            >
              <div class="grid gap-3 md:grid-cols-3">
                <For each={workspace()?.boardColumns ?? []}>
                  {(column) => (
                    <section class="rounded-lg bg-slate-50 p-3">
                      <h3 class="font-semibold">{column.title}</h3>
                      <For each={column.cards}>
                        {(card) => (
                          <p class="mt-2 rounded bg-white p-2 text-sm ring-1 ring-slate-200">
                            {card}
                          </p>
                        )}
                      </For>
                    </section>
                  )}
                </For>
              </div>
            </Show>
          </Tabs.Content>
          <Tabs.Content value="map">
            <Show
              when={workspace()?.mapNodes.length}
              fallback={<p class="workspace-empty">当前工作区暂无导图输出</p>}
            >
              <div class="space-y-3">
                <For each={workspace()?.mapNodes ?? []}>
                  {(node, index) => (
                    <section
                      class={`rounded-lg p-3 ${index() === 0 ? "bg-slate-900 text-white" : "bg-slate-50"}`}
                    >
                      <p class="font-semibold">{node.title}</p>
                      <Show when={node.detail}>
                        <p class="mt-1 text-xs opacity-75">{node.detail}</p>
                      </Show>
                    </section>
                  )}
                </For>
              </div>
            </Show>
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
                    props.controller.sendMessage();
                  }
                }}
              />
              <Button
                variant="solid"
                type="submit"
                class="workspace-send-button"
                disabled={!current().draft.trim() || current().responseStatus === "responding"}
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
