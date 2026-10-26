import { Dialog } from "@ark-ui/solid";
import { bubblePosition, type GuideRect, rectStyle } from "@sjtu-knowledge/frontend-utils/guide";
import { createMemo, Show } from "solid-js";
import { RichMessage } from "@/components/ui/rich-message";
import { X } from "@/lib/lucide";
import type { GuidePlayer } from "./createGuidePlayer";
import { guideEditorDescriptions, guideSteps, guideTargetDescriptions } from "./steps";

export function GuideOverlay(props: {
  player: GuidePlayer;
  target: GuideRect;
  viewport: GuideRect;
  bubble: { width: number; height: number };
  docked: boolean;
  bubbleRef(element: HTMLDivElement): void;
  close(): void;
}) {
  const step = () => guideSteps[props.player.step()];
  const position = createMemo(() =>
    bubblePosition(props.target, props.bubble, props.viewport, {
      docked: props.docked,
      side: false,
    }),
  );
  const last = () => props.player.step() === "locate";
  const description = () => {
    if (!props.player.busy()) return step().description;
    const frame = props.player.frame;
    if (frame.target === "editor" && frame.editor) {
      return guideEditorDescriptions[frame.editor];
    }
    return guideTargetDescriptions[frame.target] ?? step().description;
  };
  return (
    <>
      <div class="guide-spotlight" style={rectStyle(props.target)} aria-hidden="true" />
      <div
        ref={props.bubbleRef}
        class="guide-bubble"
        style={{
          left: `${position().left}px`,
          top: `${position().top}px`,
          "max-width": props.viewport.width ? `${props.viewport.width - 24}px` : undefined,
          "max-height": props.viewport.height ? `${props.viewport.height - 24}px` : undefined,
        }}
      >
        <button type="button" class="guide-close" aria-label="退出指引" onClick={props.close}>
          <X size={18} />
        </button>
        <div aria-live="polite" aria-atomic="true">
          <p class="guide-progress">{step().progress}</p>
          <Dialog.Title class="guide-title">{step().title}</Dialog.Title>
          <Dialog.Description class="guide-description">
            <RichMessage message={description()} />
          </Dialog.Description>
        </div>
        <div class="guide-actions">
          <Show when={props.player.step() !== "intro"}>
            <button type="button" onClick={props.player.previous}>
              上一步
            </button>
          </Show>
          <Show when={props.player.busy()}>
            <button type="button" onClick={props.player.togglePause}>
              {props.player.paused() ? "继续演示" : "暂停演示"}
            </button>
          </Show>
          <button
            type="button"
            class="guide-primary"
            data-guide-primary
            aria-disabled={props.player.busy()}
            onClick={() => {
              if (props.player.busy()) return;
              if (last()) props.close();
              else props.player.next();
            }}
          >
            {props.player.busy()
              ? props.player.paused()
                ? "已暂停"
                : "演示中…"
              : props.player.step() === "intro"
                ? "开始"
                : last()
                  ? "完成"
                  : "下一步"}
          </button>
        </div>
      </div>
    </>
  );
}
