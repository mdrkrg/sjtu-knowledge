import { type GuideRect, rectStyle } from "@sjtu-knowledge/frontend-utils/guide";
import { createMemo, For, Show } from "solid-js";
import { Button } from "@/components/ui";
import { AssistantMessageContent } from "@/features/workspace/components/AssistantMessageContent";
import { MarkdownView } from "@/features/workspace/components/MarkdownView";
import { ArrowUpRight, FileText, LoaderCircle, Pencil, Send, Sparkles } from "@/lib/lucide";
import type { GuidePlayer } from "./createGuidePlayer";
import { guideCitation, guideFixture, guideMessage } from "./fixtures";
import type { GuideTarget } from "./steps";

export function GuideScene(props: {
  player: GuidePlayer;
  conversation: GuideRect;
  right: GuideRect;
  register(target: GuideTarget, element: HTMLElement | undefined): void;
}) {
  const frame = () => props.player.frame;
  const message = createMemo(() => guideMessage(frame().answer, frame().answerComplete));
  return (
    <div class="guide-scene" inert aria-hidden="true">
      <section
        class="guide-conversation workspace-conversation-pane"
        style={rectStyle(props.conversation)}
      >
        <header class="workspace-conversation-header">
          <p class="workspace-eyebrow">当前会话</p>
          <h2>课程项目问答</h2>
        </header>
        <div class="guide-messages">
          <Show when={frame().sent} fallback={<p class="workspace-empty">从课程资料开始提问</p>}>
            <div class="guide-user-message workspace-bubble workspace-user-bubble">
              {guideFixture.question}
            </div>
            <div
              class="workspace-bubble workspace-assistant-bubble"
              data-source-highlighted={frame().located}
              ref={(el) => {
                props.register("answer", el);
                props.register("source-message", el);
              }}
            >
              <Show
                when={frame().answer}
                fallback={
                  <p class="guide-waiting">
                    <LoaderCircle size={16} />
                    正在查找课程资料…
                  </p>
                }
              >
                <Show
                  when={!frame().selected}
                  fallback={
                    <p>
                      {guideFixture.answer.slice(0, -guideFixture.selection.length)}
                      <mark
                        class="guide-selection-text"
                        ref={(el) => props.register("selection", el)}
                      >
                        {guideFixture.selection}
                      </mark>
                      <sup>1</sup>
                    </p>
                  }
                >
                  <AssistantMessageContent
                    message={message()}
                    activeCitationKey={frame().cited ? guideCitation.key : undefined}
                    claimRef={(_, el) => props.register("citation", el)}
                    onClaim={() => undefined}
                  />
                </Show>
              </Show>
              <Show when={frame().selectionAction}>
                <button
                  type="button"
                  class="guide-selection-action"
                  data-pressed={frame().pressed}
                  ref={(el) => props.register("create-card", el)}
                >
                  <Sparkles size={14} />
                  创建卡片
                </button>
              </Show>
            </div>
            <Show when={frame().followups}>
              <div
                class="guide-followups"
                style={{ "min-height": `${props.conversation.height}px` }}
              >
                <For each={guideFixture.followups}>
                  {(exchange, index) => (
                    <div>
                      <div class="guide-user-message workspace-bubble workspace-user-bubble">
                        {exchange.question}
                      </div>
                      <div
                        class="workspace-bubble workspace-assistant-bubble"
                        ref={(el) => {
                          if (index() === guideFixture.followups.length - 1)
                            props.register("latest-message", el);
                        }}
                      >
                        {exchange.answer}
                      </div>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </Show>
        </div>
        <div class="guide-composer" ref={(el) => props.register("composer", el)}>
          <textarea
            class="workspace-input"
            aria-label="示例问题"
            readonly
            value={frame().draft}
            placeholder="输入你想了解的课程内容"
          />
          <Button
            variant="solid"
            type="button"
            class="workspace-send-button"
            aria-label="演示发送"
            disabled={!frame().draft.trim() || (frame().sent && !frame().answerComplete)}
            data-pressed={frame().target === "send" && frame().pressed}
            ref={(el) => props.register("send", el)}
          >
            <Show
              when={frame().sent && !frame().answerComplete}
              fallback={<Send size={16} aria-hidden="true" />}
            >
              <LoaderCircle class="workspace-send-spinner" size={16} aria-hidden="true" />
            </Show>
          </Button>
        </div>
      </section>
      <aside
        class="guide-right"
        classList={{ "guide-right-open": frame().pane !== "empty" && !frame().located }}
        style={rectStyle(props.right)}
      >
        <div class="guide-tabs">
          <span classList={{ "is-active": frame().pane !== "card" }}>原文</span>
          <span classList={{ "is-active": frame().pane === "card" }}>卡片</span>
        </div>
        <Show when={frame().pane === "empty"}>
          <p class="workspace-empty">点击引用角标查看原文</p>
        </Show>
        <Show when={frame().pane === "source"}>
          <div class="guide-source" ref={(el) => props.register("source", el)}>
            <p class="guide-file-name">
              <FileText size={16} />
              {guideFixture.fileName}
            </p>
            <MarkdownView
              markdown={guideFixture.document}
              evidence={guideFixture.evidence}
              evidenceKey="guide-source"
            />
          </div>
        </Show>
        <Show when={frame().pane === "card"}>
          <section class="workspace-board">
            <article class="workspace-board-card" ref={(el) => props.register("card", el)}>
              <button
                type="button"
                class="workspace-board-card-content"
                title="回到来源消息"
                data-pressed={frame().target === "card-link" && frame().pressed}
                ref={(el) => props.register("card-link", el)}
              >
                <span>{frame().cardContent}</span>
                <ArrowUpRight size={16} />
              </button>
              <div class="workspace-board-controls">
                <button
                  type="button"
                  aria-label="演示编辑卡片"
                  data-pressed={frame().target === "edit-card" && frame().pressed}
                  ref={(el) => props.register("edit-card", el)}
                >
                  <Pencil size={15} />
                </button>
              </div>
            </article>
          </section>
        </Show>
      </aside>
      <Show when={frame().editor}>
        <div class="guide-editor-positioner" style={rectStyle(props.conversation)}>
          <section class="workspace-dialog guide-editor" ref={(el) => props.register("editor", el)}>
            <h2>{frame().editor === "create" ? "创建卡片" : "编辑卡片"}</h2>
            <label class="workspace-card-editor-label">
              卡片内容
              <textarea
                class="workspace-input workspace-card-editor"
                readonly
                value={frame().cardContent}
              />
            </label>
            <div class="workspace-dialog-actions">
              <button type="button">取消</button>
              <button class="guide-primary" type="button">
                保存
              </button>
            </div>
          </section>
        </div>
      </Show>
    </div>
  );
}
