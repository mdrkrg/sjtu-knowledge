import { createRoot } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGuidePlayer, guideTiming } from "./createGuidePlayer";
import { guideFixture } from "./fixtures";

const roots: (() => void)[] = [];
function setup(reducedMotion = false) {
  return createRoot((dispose) => {
    roots.push(dispose);
    return createGuidePlayer(() => reducedMotion);
  });
}
afterEach(() => {
  for (const dispose of roots.splice(0)) dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("guide fixture player", () => {
  it("types, streams, cites, creates/edits a card and returns to its source without requests", () => {
    vi.useFakeTimers();
    const fetch = vi.fn(() => {
      throw new Error("Guide must not make requests");
    });
    vi.stubGlobal("fetch", fetch);
    const player = setup();
    expect(player.step()).toBe("intro");
    player.next();
    vi.advanceTimersByTime(guideTiming.observe);
    expect(player.frame.draft).toBe("");
    vi.advanceTimersByTime(guideTiming.type);
    expect(player.frame.draft.length).toBeGreaterThan(0);
    expect(player.frame.draft).not.toBe(guideFixture.question);
    player.next();
    expect(player.step()).toBe("input");
    vi.runAllTimers();
    expect(player.frame.draft).toBe(guideFixture.question);

    player.next();
    vi.advanceTimersByTime(guideTiming.observe);
    expect(player.frame.target).toBe("send");
    expect(player.frame.pressed).toBe(true);
    expect(player.frame.sent).toBe(false);
    vi.advanceTimersByTime(guideTiming.press + guideTiming.observe + guideTiming.stream);
    expect(player.frame.sent).toBe(true);
    expect(player.frame.answer.length).toBeGreaterThan(0);
    expect(player.frame.answerComplete).toBe(false);
    vi.runAllTimers();
    expect(player.frame.answer).toBe(guideFixture.answer);
    expect(player.frame.answerComplete).toBe(true);

    player.next();
    expect(player.frame.target).toBe("citation");
    expect(player.frame.cited).toBe(true);
    expect(player.busy()).toBe(true);
    vi.advanceTimersByTime(guideTiming.observe);
    expect(player.frame.target).toBe("source");
    expect(player.frame.pane).toBe("source");
    player.next();
    vi.advanceTimersByTime(guideTiming.observe);
    expect(player.frame.selected).toBe(true);
    expect(player.frame.selectionAction).toBe(true);
    vi.advanceTimersByTime(guideTiming.observe + guideTiming.press);
    expect(player.frame.editor).toBe("create");
    vi.advanceTimersByTime(guideTiming.observe * 2 - 1);
    expect(player.frame.editor).toBe("create");
    vi.runAllTimers();
    expect(player.frame.editor).toBeNull();
    expect(player.frame.pane).toBe("card");
    expect(player.frame.cardContent).toBe(guideFixture.selection);
    player.next();
    vi.runAllTimers();
    expect(player.frame.editor).toBeNull();
    expect(player.frame.cardContent).toBe(guideFixture.editedCard);
    player.next();
    expect(player.step()).toBe("locate");
    expect(player.frame.followups).toBe(true);
    expect(player.frame.target).toBe("latest-message");
    expect(player.frame.pane).toBe("empty");
    vi.advanceTimersByTime(guideTiming.observe);
    expect(player.frame.target).toBe("card-link");
    expect(player.frame.pane).toBe("card");
    expect(player.frame.located).toBe(false);
    vi.advanceTimersByTime(guideTiming.observe);
    expect(player.frame.pressed).toBe(true);
    vi.runAllTimers();
    expect(player.frame.target).toBe("source-message");
    expect(player.frame.located).toBe(true);
    expect(player.frame.pressed).toBe(false);
    player.next();
    expect(player.step()).toBe("locate");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("pauses with the remaining observation time, blocks advancing and cancels on exit", () => {
    vi.useFakeTimers();
    const player = setup();
    player.next();
    vi.advanceTimersByTime(500);
    player.togglePause();
    expect(player.paused()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    player.next();
    vi.advanceTimersByTime(10000);
    expect(player.step()).toBe("input");
    expect(player.frame.draft).toBe("");
    player.togglePause();
    vi.advanceTimersByTime(guideTiming.observe - 500 + guideTiming.type - 1);
    expect(player.frame.draft).toBe("");
    vi.advanceTimersByTime(1);
    expect(player.frame.draft).not.toBe("");
    player.togglePause();
    const before = JSON.stringify(player.frame);
    roots.pop()?.();
    player.togglePause();
    vi.runAllTimers();
    expect(JSON.stringify(player.frame)).toBe(before);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("shows deterministic final frames without animation for reduced motion", () => {
    vi.useFakeTimers();
    const player = setup(true);
    for (let index = 0; index < 6; index++) {
      player.next();
      expect(player.busy()).toBe(false);
    }
    expect(player.frame.cardContent).toBe(guideFixture.editedCard);
    expect(player.frame.located).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("restores each previous final frame, including the unedited card, and supports replay", () => {
    vi.useFakeTimers();
    const player = setup(true);
    const snapshots = [{ step: player.step(), frame: { ...player.frame } }];
    for (let index = 0; index < 6; index++) {
      player.next();
      snapshots.push({ step: player.step(), frame: { ...player.frame } });
    }
    for (let index = 5; index >= 0; index--) {
      player.previous();
      expect(player.step()).toBe(snapshots[index].step);
      expect({ ...player.frame }).toEqual(snapshots[index].frame);
      expect(player.busy()).toBe(false);
      expect(player.paused()).toBe(false);
    }
    player.previous();
    expect(player.step()).toBe("intro");
    for (let index = 1; index <= 6; index++) {
      player.next();
      expect({ ...player.frame }).toEqual(snapshots[index].frame);
    }
  });

  it.each([false, true])("cancels active playback when returning (paused: %s)", (paused) => {
    vi.useFakeTimers();
    const player = setup();
    player.next();
    vi.runAllTimers();
    const before = { ...player.frame };
    player.next();
    vi.advanceTimersByTime(guideTiming.observe + guideTiming.press + guideTiming.observe);
    if (paused) player.togglePause();
    player.previous();
    expect(player.step()).toBe("input");
    expect(player.busy()).toBe(false);
    expect(player.paused()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    player.togglePause();
    vi.runAllTimers();
    expect({ ...player.frame }).toEqual(before);
    player.next();
    vi.runAllTimers();
    expect(player.frame.answer).toBe(guideFixture.answer);
    roots.pop()?.();
    player.previous();
    expect(player.step()).toBe("answer");
  });

  it.each([
    1, 2, 3, 4, 5, 6,
  ])("cancels step %i on disposal and starts fresh on reentry", (steps) => {
    vi.useFakeTimers();
    const player = setup();
    for (let index = 1; index < steps; index++) {
      player.next();
      vi.runAllTimers();
    }
    player.next();
    vi.advanceTimersByTime(50);
    const before = JSON.stringify(player.frame);
    roots.pop()?.();
    expect(vi.getTimerCount()).toBe(0);
    player.next();
    vi.runAllTimers();
    expect(JSON.stringify(player.frame)).toBe(before);
    const fresh = setup();
    expect(fresh.step()).toBe("intro");
    expect(fresh.frame.draft).toBe("");
    expect(fresh.frame.pane).toBe("empty");
  });
});
