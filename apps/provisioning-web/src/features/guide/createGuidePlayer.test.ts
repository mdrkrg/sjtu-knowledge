import { createRoot } from "solid-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createGuidePlayer, guideTiming } from "./createGuidePlayer";
import { type GuideDemo, guideSteps } from "./steps";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function session(demo: GuideDemo, reduced = false) {
  return createRoot((dispose) => ({ player: createGuidePlayer(() => reduced, demo), dispose }));
}

it.each(
  Object.keys(guideSteps) as GuideDemo[],
)("plays %s independently and stays on that topic", (demo) => {
  const { player, dispose } = session(demo, true);
  player.play();
  expect(player.step()).toBe(demo);
  expect(player.busy()).toBe(false);
  expect(player.frame.dialog).toBeNull();
  switch (demo) {
    case "connect":
      expect(player.frame.connected).toBe(true);
      expect(player.frame.authorization).toBeNull();
      expect(player.frame.workspace).toBeNull();
      break;
    case "authorize":
    case "connection":
      expect(player.frame.authorization).toBe("active");
      expect(player.frame.workspaceAvailable).toBe(true);
      expect(player.frame.content).toBe("success");
      break;
    case "pause":
      expect(player.frame.paused).toBe(true);
      expect(player.frame.workspaceAvailable).toBe(true);
      break;
    case "resume":
      expect(player.frame.paused).toBe(false);
      break;
    case "resync":
      expect(player.frame.content).toBe("success");
      expect(player.frame.roster).toBe("success");
      break;
    case "roster":
      expect(player.frame.pane).toBe("roster");
      expect(player.frame.page).toBe(2);
      expect(player.frame.search).toBe("");
      break;
    case "revokeRemaining":
      expect(player.frame.authorization).toBe("revoked");
      expect(player.frame.workspace).toBe("active");
      expect(player.frame.workspaceAvailable).toBe(true);
      break;
    case "revokeLast":
      expect(player.frame.workspace).toBe("purged");
      expect(player.frame.workspaceAvailable).toBe(false);
  }
  dispose();
});

it("does not revoke or delete before accepting the second confirmation", () => {
  const { player, dispose } = session("revokeLast");
  player.play();
  vi.advanceTimersByTime(2 * (guideTiming.observe + guideTiming.press));
  expect(player.frame.dialog).toBe("delete");
  expect(player.frame.authorization).toBe("active");
  expect(player.frame.workspaceAvailable).toBe(true);
  expect(player.frame.workspace).toBe("active");
  vi.advanceTimersByTime(guideTiming.observe + guideTiming.press);
  expect(player.frame.workspace).toBe("deleting");
  vi.runAllTimers();
  expect(player.frame.workspace).toBe("purged");
  dispose();
});

it("blocks repeat playback and preserves the remaining wait while paused", () => {
  const { player, dispose } = session("authorize");
  player.play();
  vi.advanceTimersByTime(700);
  player.play();
  player.togglePause();
  vi.advanceTimersByTime(20_000);
  expect(player.frame.pressed).toBe(false);
  player.togglePause();
  vi.advanceTimersByTime(guideTiming.observe - 701);
  expect(player.frame.pressed).toBe(false);
  vi.advanceTimersByTime(1);
  expect(player.frame.pressed).toBe(true);
  vi.runAllTimers();
  expect(player.frame.authorization).toBe("active");
  dispose();
});

it("replays from the topic's initial state rather than a previous result", () => {
  const { player, dispose } = session("revokeLast");
  player.play();
  vi.runAllTimers();
  player.play();
  expect(player.frame.workspace).toBe("active");
  expect(player.frame.authorization).toBe("active");
  expect(player.frame.workspaceAvailable).toBe(true);
  dispose();
});

it("cancels paused playback on disposal and a new session has no old result", () => {
  const { player, dispose } = session("authorize");
  player.play();
  player.togglePause();
  dispose();
  vi.runAllTimers();
  expect(player.frame.authorization).toBeNull();
  const next = session("resume");
  expect(next.player.frame.paused).toBe(true);
  expect(next.player.busy()).toBe(false);
  next.dispose();
});
