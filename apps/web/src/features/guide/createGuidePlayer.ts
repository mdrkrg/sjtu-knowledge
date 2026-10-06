import { batch, createSignal, onCleanup } from "solid-js";
import { createStore } from "solid-js/store";
import { guideFixture } from "./fixtures";
import type { GuideStep, GuideTarget } from "./steps";

interface GuideFrame {
  target: GuideTarget;
  draft: string;
  sent: boolean;
  answer: string;
  answerComplete: boolean;
  cited: boolean;
  selected: boolean;
  selectionAction: boolean;
  pane: "empty" | "source" | "card";
  editor: "create" | "edit" | null;
  cardContent: string;
  pressed: boolean;
  followups: boolean;
  located: boolean;
}

type FrameChange = { after: number; patch: Partial<GuideFrame> };

// Allow the spotlight to arrive, then leave time to observe before acting.
export const guideTiming = { observe: 1800, press: 450, type: 60, stream: 140 };

export function createGuidePlayer(reducedMotion: () => boolean) {
  const [step, setStep] = createSignal<GuideStep>("intro");
  const [busy, setBusy] = createSignal(false);
  const [paused, setPaused] = createSignal(false);
  const [frame, setFrame] = createStore<GuideFrame>({
    target: "intro",
    draft: "",
    sent: false,
    answer: "",
    answerComplete: false,
    cited: false,
    selected: false,
    selectionAction: false,
    pane: "empty",
    editor: null,
    cardContent: guideFixture.selection,
    pressed: false,
    followups: false,
    located: false,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: (() => void) | undefined;
  let remaining = 0;
  let started = 0;
  let disposed = false;
  const history: { step: GuideStep; frame: GuideFrame }[] = [];
  const cancel = () => {
    clearTimeout(timer);
    pending = undefined;
  };
  onCleanup(() => {
    disposed = true;
    cancel();
  });

  const schedule = () => {
    started = Date.now();
    timer = setTimeout(() => {
      const action = pending;
      pending = undefined;
      action?.();
    }, remaining);
  };
  const togglePause = () => {
    if (!busy() || disposed) return;
    if (paused()) {
      setPaused(false);
      schedule();
    } else {
      clearTimeout(timer);
      remaining = Math.max(0, remaining - (Date.now() - started));
      setPaused(true);
    }
  };

  const play = (next: GuideStep, changes: FrameChange[]) => {
    if (busy() || disposed) return;
    history.push({ step: step(), frame: { ...frame } });
    batch(() => {
      setStep(next);
      setBusy(true);
      setPaused(false);
    });
    if (reducedMotion()) {
      batch(() => {
        for (const change of changes) setFrame(change.patch);
        setBusy(false);
      });
      return;
    }
    const advance = (index: number) => {
      if (disposed) return;
      const change = changes[index];
      if (!change) {
        setBusy(false);
        return;
      }
      if (change.after === 0) {
        setFrame(change.patch);
        advance(index + 1);
        return;
      }
      remaining = change.after;
      pending = () => {
        setFrame(change.patch);
        advance(index + 1);
      };
      schedule();
    };
    advance(0);
  };

  const previous = () => {
    if (disposed) return;
    const snapshot = history.pop();
    if (!snapshot) return;
    cancel();
    batch(() => {
      setBusy(false);
      setPaused(false);
      setStep(snapshot.step);
      setFrame(snapshot.frame);
    });
  };

  const next = () => {
    switch (step()) {
      case "intro":
        play("input", [
          { after: 0, patch: { target: "composer" } },
          { after: guideTiming.observe, patch: {} },
          ...Array.from(guideFixture.question).map((_, index) => ({
            after: guideTiming.type,
            patch: { draft: guideFixture.question.slice(0, index + 1) },
          })),
        ]);
        break;
      case "input":
        play("answer", [
          { after: 0, patch: { target: "send" } },
          { after: guideTiming.observe, patch: { pressed: true } },
          {
            after: guideTiming.press,
            patch: { pressed: false, sent: true, draft: "", target: "answer" },
          },
          { after: guideTiming.observe, patch: {} },
          ...Array.from({ length: Math.ceil(guideFixture.answer.length / 4) }, (_, index) => ({
            after: guideTiming.stream,
            patch: { answer: guideFixture.answer.slice(0, (index + 1) * 4) },
          })),
          { after: 0, patch: { answerComplete: true } },
        ]);
        break;
      case "answer":
        // The citation superscript is not an interactive control in the guide.
        // Highlight it, hold for observation, then reveal the cited source.
        play("source", [
          { after: 0, patch: { target: "citation", cited: true } },
          { after: guideTiming.observe, patch: { target: "source", pane: "source" } },
        ]);
        break;
      case "source":
        play("card", [
          { after: 0, patch: { target: "selection", pane: "empty", selected: true } },
          { after: guideTiming.observe, patch: { target: "create-card", selectionAction: true } },
          { after: guideTiming.observe, patch: { pressed: true } },
          {
            after: guideTiming.press,
            patch: { target: "editor", editor: "create", selectionAction: false, pressed: false },
          },
          {
            after: guideTiming.observe * 2,
            patch: { target: "card", editor: null, pane: "card", selected: false },
          },
        ]);
        break;
      case "card":
        play("edit", [
          { after: 0, patch: { target: "edit-card" } },
          { after: guideTiming.observe, patch: { pressed: true } },
          { after: guideTiming.press, patch: { target: "editor", editor: "edit", pressed: false } },
          { after: guideTiming.observe, patch: { cardContent: guideFixture.editedCard } },
          { after: guideTiming.observe * 2, patch: { target: "card", editor: null } },
        ]);
        break;
      case "edit":
        play("locate", [
          { after: 0, patch: { target: "latest-message", followups: true, pane: "empty" } },
          { after: guideTiming.observe, patch: { target: "card-link", pane: "card" } },
          { after: guideTiming.observe, patch: { pressed: true } },
          {
            after: guideTiming.press,
            patch: { target: "source-message", located: true, pressed: false },
          },
        ]);
        break;
      case "locate":
        break;
    }
  };
  return { step, busy, paused, frame, next, previous, togglePause };
}

export type GuidePlayer = ReturnType<typeof createGuidePlayer>;
