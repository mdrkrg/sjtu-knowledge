import { Dialog } from "@ark-ui/solid/dialog";
import {
  clipRect,
  type GuideRect,
  guideDock,
  sceneRect,
} from "@sjtu-knowledge/frontend-utils/guide";
import CircleHelp from "lucide-solid/icons/circle-help";
import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js";
import { createStore } from "solid-js/store";
import { Portal } from "solid-js/web";
import { css } from "styled-system/css";
import { createGuidePlayer } from "./createGuidePlayer";
import { GuideHelp } from "./GuideHelp";
import { GuideOverlay } from "./GuideOverlay";
import { GuideScene } from "./GuideScene";
import type { GuideDemo, GuideTarget } from "./steps";
import { guideStyles as gs } from "./styles";
import { defaultGuideTopic, type GuideContext, type GuideTopic } from "./topics";

export function GuideHost(props: { context: GuideContext; disabled?: boolean }) {
  const [context, setContext] = createSignal<GuideContext>();
  let trigger!: HTMLButtonElement;
  return (
    <>
      <button
        type="button"
        class={css(
          gs.helpEntry,
          props.context.kind === "course" && gs.courseHelp,
          props.context.kind === "statuses" && gs.statusHelp,
        )}
        ref={trigger}
        disabled={props.disabled}
        aria-label={
          props.context.kind === "course"
            ? `${props.context.course.name}（${props.context.course.code}）操作说明`
            : props.context.kind === "statuses"
              ? "课程状态说明"
              : "Canvas 连接说明"
        }
        title={props.context.kind === "statuses" ? "课程状态说明" : undefined}
        onClick={() => setContext(props.context)}
      >
        <Show
          when={props.context.kind === "statuses"}
          fallback={props.context.kind === "course" ? "操作说明" : "连接说明"}
        >
          <CircleHelp size={18} aria-hidden="true" />
        </Show>
      </button>
      <Show when={context()} keyed>
        {(current) => (
          <GuideSession context={current} trigger={trigger} close={() => setContext(undefined)} />
        )}
      </Show>
    </>
  );
}

function GuideSession(props: { context: GuideContext; trigger: HTMLButtonElement; close(): void }) {
  const [topic, setTopic] = createSignal<GuideTopic>(defaultGuideTopic(props.context));
  const [demo, setDemo] = createSignal<GuideDemo>();
  let content: HTMLDivElement | undefined;
  const back = () => {
    const previous = demo();
    setDemo(undefined);
    content
      ?.querySelector<HTMLElement>(`[data-guide-primary="${previous}"]`)
      ?.focus({ preventScroll: true });
  };
  const select = (next: GuideTopic) => {
    setTopic(next);
    const target =
      content?.querySelector<HTMLElement>("[data-guide-primary]") ??
      content?.querySelector<HTMLElement>("button");
    target?.focus({ preventScroll: true });
  };
  return (
    <Dialog.Root
      open
      closeOnInteractOutside={false}
      initialFocusEl={() =>
        content?.querySelector<HTMLElement>("[data-guide-primary]") ??
        content?.querySelector<HTMLElement>("button") ??
        null
      }
      finalFocusEl={() => props.trigger}
      onOpenChange={(details) => !details.open && props.close()}
    >
      <Portal>
        <Dialog.Positioner class={css(gs.positioner)}>
          <Dialog.Content ref={content} class={css(gs.session, !demo() && gs.helpSession)}>
            <Show
              when={demo()}
              keyed
              fallback={
                <GuideHelp
                  context={props.context}
                  topic={topic()}
                  select={select}
                  play={setDemo}
                  close={props.close}
                />
              }
            >
              {(current) => <GuideDemoSession demo={current} close={props.close} back={back} />}
            </Show>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}

function GuideDemoSession(props: { demo: GuideDemo; close(): void; back(): void }) {
  const player = createGuidePlayer(
    () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
    props.demo,
  );
  const elements = new Map<GuideTarget, HTMLElement>();
  const empty: GuideRect = { left: 0, top: 0, width: 0, height: 0 };
  const [layout, setLayout] = createStore({
    viewport: { ...empty },
    scene: { ...empty },
    target: { ...empty },
    bubble: { width: 340, height: 240 },
    ready: false,
  });
  const [motionReady, setMotionReady] = createSignal(false);
  let content: HTMLDivElement | undefined;
  let bubble: HTMLDivElement | undefined;
  let scene: HTMLElement | undefined;
  let observer: ResizeObserver | undefined;
  let frame = 0;
  let entranceFrame = 0;
  let motionFrame = 0;
  let initialized = false;
  let disposed = false;

  const measure = () => {
    frame = 0;
    if (disposed) return;
    const visual = window.visualViewport;
    const viewport = {
      left: visual?.offsetLeft ?? 0,
      top: visual?.offsetTop ?? 0,
      width: visual?.width ?? window.innerWidth,
      height: visual?.height ?? window.innerHeight,
    };
    const size = bubble?.getBoundingClientRect();
    const bubbleSize = { width: size?.width || 340, height: size?.height || 240 };
    const bounds = sceneRect(viewport, bubbleSize, guideDock(viewport));
    const target = elements.get(player.frame.target);
    if (target?.isConnected) {
      // Never scroll the document or the live course page. Oversized targets
      // align to the top instead of oscillating between their top and bottom.
      for (
        let parent = target.parentElement;
        parent && parent !== content;
        parent = parent.parentElement
      ) {
        if (!/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) continue;
        const container = parent.getBoundingClientRect();
        const rect = target.getBoundingClientRect();
        if (rect.height > container.height || rect.top < container.top)
          parent.scrollTop += rect.top - container.top;
        else if (rect.bottom > container.bottom) parent.scrollTop += rect.bottom - container.bottom;
      }
    }
    let targetRect = clipRect(
      target?.isConnected ? target.getBoundingClientRect() : bounds,
      viewport,
    );
    if (target?.isConnected) {
      for (
        let parent = target.parentElement;
        parent && parent !== content;
        parent = parent.parentElement
      ) {
        if (/(auto|scroll|hidden)/.test(getComputedStyle(parent).overflowY))
          targetRect = clipRect(targetRect, parent.getBoundingClientRect());
      }
    }
    setLayout({ viewport, scene: bounds, bubble: bubbleSize, target: targetRect });
    if (!initialized) {
      initialized = true;
      entranceFrame = requestAnimationFrame(() => {
        measure();
        bubble?.getBoundingClientRect();
        setLayout("ready", true);
        motionFrame = requestAnimationFrame(() => {
          setMotionReady(true);
          if (!bubble?.contains(document.activeElement))
            content
              ?.querySelector<HTMLElement>("[data-guide-primary]")
              ?.focus({ preventScroll: true });
        });
      });
    }
  };
  const schedule = () => {
    if (!disposed && !frame) frame = requestAnimationFrame(measure);
  };
  const register = (target: GuideTarget, element: HTMLElement) => {
    const old = elements.get(target);
    if (old === element) return;
    if (old) observer?.unobserve(old);
    elements.set(target, element);
    observer?.observe(element);
    schedule();
  };
  createEffect(() => {
    player.frame.target;
    player.frame.dialog;
    player.frame.pane;
    player.busy();
    schedule();
  });
  onMount(() => {
    player.play();
    observer = new ResizeObserver(schedule);
    for (const element of [bubble, scene, ...elements.values()])
      if (element) observer.observe(element);
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    window.visualViewport?.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("scroll", schedule);
    schedule();
  });
  onCleanup(() => {
    disposed = true;
    cancelAnimationFrame(frame);
    cancelAnimationFrame(entranceFrame);
    cancelAnimationFrame(motionFrame);
    observer?.disconnect();
    window.removeEventListener("resize", schedule);
    window.removeEventListener("scroll", schedule, true);
    window.visualViewport?.removeEventListener("resize", schedule);
    window.visualViewport?.removeEventListener("scroll", schedule);
  });
  return (
    <div
      ref={content}
      class={css(gs.session, !layout.ready && gs.hidden)}
      style={{
        "--guide-vw": `${layout.viewport.width}px`,
        "--guide-vh": `${layout.viewport.height}px`,
      }}
    >
      <GuideScene
        player={player}
        bounds={layout.scene}
        register={register}
        sceneRef={(el) => {
          if (scene) observer?.unobserve(scene);
          scene = el;
          observer?.observe(el);
          schedule();
        }}
      />
      <GuideOverlay
        player={player}
        target={layout.target}
        viewport={layout.viewport}
        bubble={layout.bubble}
        motionReady={motionReady()}
        bubbleRef={(el) => {
          bubble = el;
        }}
        close={props.close}
        back={props.back}
      />
    </div>
  );
}
