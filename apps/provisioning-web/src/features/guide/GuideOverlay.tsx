import { Dialog } from "@ark-ui/solid/dialog";
import {
  bubblePosition,
  type GuideRect,
  guideDock,
  rectVariables,
} from "@sjtu-knowledge/frontend-utils/guide";
import X from "lucide-solid/icons/x";
import { createMemo, Show } from "solid-js";
import { css } from "styled-system/css";
import { RichMessage } from "@/components/rich-message";
import { Button } from "@/components/ui";
import { styles } from "@/styles/ui";
import type { GuidePlayer } from "./createGuidePlayer";
import { guideDialogCopy, guideSteps, guideTargetDescriptions } from "./steps";
import { guideStyles as gs } from "./styles";

export function GuideOverlay(props: {
  player: GuidePlayer;
  target: GuideRect;
  viewport: GuideRect;
  bubble: { width: number; height: number };
  motionReady: boolean;
  bubbleRef(element: HTMLDivElement): void;
  close(): void;
  back(): void;
}) {
  const step = () => guideSteps[props.player.step()];
  const position = createMemo(() =>
    bubblePosition(props.target, props.bubble, props.viewport, guideDock(props.viewport)),
  );
  const description = () => {
    if (!props.player.busy()) return step().description;
    if (props.player.frame.dialog) return guideDialogCopy[props.player.frame.dialog].description;
    return guideTargetDescriptions[props.player.frame.target] ?? step().description;
  };
  return (
    <>
      <div
        class={css(gs.spotlight, !props.motionReady && gs.still)}
        style={rectVariables(props.target)}
        aria-hidden="true"
      />
      <div
        ref={props.bubbleRef}
        class={css(gs.bubble, !props.motionReady && gs.still)}
        style={{
          "--guide-x": `${position().left}px`,
          "--guide-y": `${position().top}px`,
        }}
      >
        <button type="button" class={css(gs.close)} aria-label="退出指引" onClick={props.close}>
          <X size={18} aria-hidden="true" />
        </button>
        <div aria-live="polite" aria-atomic="true">
          <p class={css(gs.progress)}>示例演示 · 不会修改真实课程</p>
          <Dialog.Title class={css(gs.title)}>{step().title}</Dialog.Title>
          <Dialog.Description class={css(gs.description)}>
            <RichMessage message={description()} />
          </Dialog.Description>
        </div>
        <div class={css(styles.actions)}>
          <Button tone="quiet" type="button" onClick={props.back}>
            返回说明
          </Button>
          <Show when={props.player.busy()}>
            <Button tone="quiet" type="button" onClick={props.player.togglePause}>
              {props.player.paused() ? "继续演示" : "暂停演示"}
            </Button>
          </Show>
          <Button
            type="button"
            data-guide-primary
            aria-disabled={props.player.busy()}
            css={props.player.busy() ? gs.busy : undefined}
            onClick={() => {
              if (props.player.busy()) return;
              props.player.play();
            }}
          >
            {props.player.busy() ? (props.player.paused() ? "已暂停" : "演示中…") : "重新播放"}
          </Button>
        </div>
      </div>
    </>
  );
}
