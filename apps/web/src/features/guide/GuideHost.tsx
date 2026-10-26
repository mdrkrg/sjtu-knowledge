import { Dialog } from "@ark-ui/solid";
import { clipRect, type GuideRect } from "@sjtu-knowledge/frontend-utils/guide";
import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js";
import { createStore } from "solid-js/store";
import { Portal } from "solid-js/web";
import { CircleHelp } from "@/lib/lucide";
import { createGuidePlayer } from "./createGuidePlayer";
import { GuideOverlay } from "./GuideOverlay";
import { GuideScene } from "./GuideScene";
import type { GuideTarget } from "./steps";
import "./guide.css";

export function GuideHost() {
  const [open, setOpen] = createSignal(false);
  let trigger!: HTMLButtonElement;
  return (
    <>
      <button
        ref={trigger}
        type="button"
        class="guide-trigger"
        aria-label="使用指引"
        onClick={() => setOpen(true)}
      >
        <CircleHelp size={18} aria-hidden="true" />
        <span>使用指引</span>
      </button>
      <Show when={open()}>
        <GuideSession trigger={trigger} close={() => setOpen(false)} />
      </Show>
    </>
  );
}

function GuideSession(props: { trigger: HTMLButtonElement; close(): void }) {
  const reducedMotion = () =>
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const player = createGuidePlayer(reducedMotion);
  const [motionReady, setMotionReady] = createSignal(false);
  const elements = new Map<GuideTarget, HTMLElement>([["intro", props.trigger]]);
  const emptyRect: GuideRect = { left: 0, top: 0, width: 0, height: 0 };
  const [layout, setLayout] = createStore({
    viewport: { ...emptyRect },
    conversation: { ...emptyRect },
    right: { ...emptyRect },
    target: { ...emptyRect },
    bubble: { width: 320, height: 200 },
    docked: false,
    ready: false,
  });
  let content: HTMLDivElement | undefined;
  let bubble: HTMLDivElement | undefined;
  let observer: ResizeObserver | undefined;
  let animationFrame = 0;
  let entranceFrame = 0;
  let motionFrame = 0;
  let initialized = false;
  let disposed = false;
  let lastTarget: HTMLElement | undefined;
  const root = props.trigger.closest(".workspace-page");
  const conversation = root?.querySelector<HTMLElement>('[data-workspace-panel="conversation"]');
  const right = root?.querySelector<HTMLElement>('[data-workspace-panel="right"]');

  const measure = () => {
    animationFrame = 0;
    if (disposed) return;
    const visual = window.visualViewport;
    const viewport = {
      left: visual?.offsetLeft ?? 0,
      top: visual?.offsetTop ?? 0,
      width: visual?.width ?? window.innerWidth,
      height: visual?.height ?? window.innerHeight,
    };
    const bubbleRect = bubble?.getBoundingClientRect();
    const bubbleSize = { width: bubbleRect?.width || 320, height: bubbleRect?.height || 200 };
    const docked = viewport.width < 1280 || viewport.height < 600;
    const conversationRect = clipRect(conversation?.getBoundingClientRect() ?? viewport, viewport);
    if (viewport.height < 480 && viewport.width >= 480) {
      conversationRect.left = viewport.left;
      conversationRect.width = Math.max(0, viewport.width - bubbleSize.width - 24);
    } else if (docked) {
      conversationRect.height = Math.max(
        0,
        viewport.top + viewport.height - bubbleSize.height - 24 - conversationRect.top,
      );
    }
    const rightRect = right?.getBoundingClientRect();
    const target = elements.get(player.frame.target);
    if (target?.isConnected && target !== lastTarget && player.frame.target !== "intro") {
      // Only scroll isolated scene containers, not the document or live workspace.
      for (
        let parent = target.parentElement;
        parent && parent !== content;
        parent = parent.parentElement
      ) {
        if (!/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) continue;
        const bounds = parent.getBoundingClientRect();
        const rect = target.getBoundingClientRect();
        if (rect.bottom > bounds.bottom) parent.scrollTop += rect.bottom - bounds.bottom;
        if (rect.top < bounds.top) parent.scrollTop -= bounds.top - rect.top;
      }
      lastTarget = target;
    }
    let targetRect = clipRect(
      target?.isConnected ? target.getBoundingClientRect() : conversationRect,
      viewport,
    );
    if (target?.isConnected && player.frame.target !== "intro") {
      for (
        let parent = target.parentElement;
        parent && parent !== content;
        parent = parent.parentElement
      ) {
        if (/(auto|scroll|hidden)/.test(getComputedStyle(parent).overflowY)) {
          targetRect = clipRect(targetRect, parent.getBoundingClientRect());
        }
      }
    }
    setLayout({
      viewport,
      bubble: bubbleSize,
      docked,
      conversation: conversationRect,
      right: docked || !rightRect?.width ? conversationRect : clipRect(rightRect, viewport),
      target: targetRect,
    });
    if (!initialized) {
      initialized = true;
      entranceFrame = requestAnimationFrame(() => {
        // Measure again after applying viewport constraints, while still hidden.
        measure();
        // Commit the positioned styles before enabling CSS transitions.
        bubble?.getBoundingClientRect();
        setLayout("ready", true);
        motionFrame = requestAnimationFrame(() => {
          setMotionReady(true);
          // Ark's initial focus can run while the session is still hidden.
          // Focus after revealing it without moving the measured workspace.
          if (!bubble?.contains(document.activeElement)) {
            content
              ?.querySelector<HTMLElement>("[data-guide-primary]")
              ?.focus({ preventScroll: true });
          }
        });
      });
    }
  };
  const schedule = () => {
    if (!disposed && !animationFrame) animationFrame = requestAnimationFrame(measure);
  };
  const register = (target: GuideTarget, element: HTMLElement | undefined) => {
    const previous = elements.get(target);
    if (previous === element) return;
    if (previous) observer?.unobserve(previous);
    if (element) {
      elements.set(target, element);
      observer?.observe(element);
    } else elements.delete(target);
    schedule();
  };
  createEffect(() => {
    player.frame.target;
    player.frame.answer;
    player.frame.editor;
    player.busy();
    schedule();
  });
  onMount(() => {
    observer = new ResizeObserver(schedule);
    for (const element of [conversation, right, bubble, ...elements.values()]) {
      if (element) observer.observe(element);
    }
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    window.visualViewport?.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("scroll", schedule);
    schedule();
  });
  onCleanup(() => {
    disposed = true;
    cancelAnimationFrame(animationFrame);
    cancelAnimationFrame(entranceFrame);
    cancelAnimationFrame(motionFrame);
    observer?.disconnect();
    window.removeEventListener("resize", schedule);
    window.removeEventListener("scroll", schedule, true);
    window.visualViewport?.removeEventListener("resize", schedule);
    window.visualViewport?.removeEventListener("scroll", schedule);
  });
  return (
    <Dialog.Root
      open
      closeOnInteractOutside={false}
      initialFocusEl={() => content?.querySelector<HTMLElement>("[data-guide-primary]") ?? null}
      finalFocusEl={() => props.trigger}
      onOpenChange={(details) => !details.open && props.close()}
    >
      <Portal>
        <Dialog.Positioner class="guide-positioner">
          <Dialog.Content
            ref={content}
            class="guide-session workspace-theme"
            data-ready={layout.ready}
            data-motion-ready={motionReady()}
          >
            <Show when={player.step() !== "intro"}>
              <GuideScene
                player={player}
                conversation={layout.conversation}
                right={layout.right}
                register={register}
              />
            </Show>
            <GuideOverlay
              player={player}
              target={layout.target}
              viewport={layout.viewport}
              bubble={layout.bubble}
              docked={layout.docked}
              bubbleRef={(el) => {
                bubble = el;
              }}
              close={props.close}
            />
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
