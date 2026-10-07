import type {
  ContentSyncStatus,
  CourseTeacherStatus,
  GrantStatus,
  RosterSyncStatus,
} from "@sjtu-knowledge/provisioning-core";
import { batch, createSignal, onCleanup } from "solid-js";
import { createStore } from "solid-js/store";
import { guideSearch } from "./fixtures";
import type { GuideDemo, GuideDialog, GuideTarget } from "./steps";

interface GuideFrame {
  target: GuideTarget;
  authorization: CourseTeacherStatus | null;
  workspace: GrantStatus | null;
  workspaceAvailable: boolean;
  content: ContentSyncStatus | null;
  roster: RosterSyncStatus | null;
  paused: boolean;
  connected: boolean;
  teachers: number;
  dialog: GuideDialog | null;
  pressed: boolean;
  pane: "course" | "roster";
  memberStatus: "active" | "left";
  searchInput: string;
  search: string;
  page: number;
}

type FrameChange = { after: number; patch: Partial<GuideFrame> };
// Leave enough time to read each step and see the pressed control before the
// next action lands; the spotlight transition alone takes 420ms.
export const guideTiming = { observe: 2600, press: 700, type: 80 };

const active: Partial<GuideFrame> = {
  authorization: "active",
  workspace: "active",
  workspaceAvailable: true,
  content: "success",
  roster: "success",
  paused: false,
};
const focus = (target: GuideTarget): FrameChange => ({ after: 0, patch: { target } });
const hold = (patch: Partial<GuideFrame> = {}): FrameChange => ({
  after: guideTiming.observe,
  patch,
});
const press = (): FrameChange => hold({ pressed: true });
const click = (patch: Partial<GuideFrame>): FrameChange => ({
  after: guideTiming.press,
  patch: { pressed: false, ...patch },
});
function confirm(
  target: GuideTarget,
  dialog: GuideDialog,
  result: Partial<GuideFrame>,
): FrameChange[] {
  return [
    focus(target),
    press(),
    click({ dialog, target: "confirm" }),
    press(),
    click({ dialog: null, target: "status", ...result }),
    hold(),
  ];
}

function initialFrame(demo: GuideDemo): GuideFrame {
  const unconnected = demo === "connect" || demo === "connection";
  const unauthorized = demo === "connect" || demo === "authorize";
  return {
    target: "status",
    authorization: null,
    workspace: null,
    workspaceAvailable: false,
    content: null,
    roster: null,
    paused: false,
    connected: !unconnected,
    teachers: demo === "revokeLast" ? 1 : 2,
    dialog: null,
    pressed: false,
    pane: "course",
    memberStatus: "active",
    searchInput: "",
    search: "",
    page: 1,
    ...(!unauthorized ? active : {}),
    ...(demo === "connection" ? { workspace: "reauthorize" as const } : {}),
    ...(demo === "resume" ? { paused: true } : {}),
    ...(demo === "resync" ? { content: "failed" as const } : {}),
  };
}

export function createGuidePlayer(reducedMotion: () => boolean, demo: GuideDemo) {
  const [busy, setBusy] = createSignal(false);
  const [paused, setPaused] = createSignal(false);
  const [frame, setFrame] = createStore(initialFrame(demo));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: (() => void) | undefined;
  let remaining = 0;
  let started = 0;
  let disposed = false;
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
  const playChanges = (changes: FrameChange[]) => {
    if (busy() || disposed) return;
    batch(() => {
      setFrame(initialFrame(demo));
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
  const play = () => {
    switch (demo) {
      case "connect":
        playChanges([
          focus("reconnect"),
          press(),
          click({ connected: true, target: "status" }),
          hold(),
        ]);
        break;
      case "authorize":
        playChanges([
          ...confirm("authorize", "authorize", { authorization: "pending", workspace: "pending" }),
          hold({ ...active, content: "running", roster: null }),
          hold(active),
        ]);
        break;
      case "connection":
        playChanges([
          focus("reconnect"),
          press(),
          click({ connected: true, target: "recover" }),
          hold(),
          ...confirm("recover", "recover", active),
        ]);
        break;
      case "pause":
        playChanges(confirm("pause", "pause", { paused: true }));
        break;
      case "resume":
        playChanges(confirm("resume", "resume", { paused: false }));
        break;
      case "resync":
        playChanges([
          ...confirm("resync", "resync", { content: "running" }),
          hold({ content: "success" }),
        ]);
        break;
      case "roster":
        playChanges([
          focus("roster"),
          press(),
          click({ pane: "roster", target: "members" }),
          hold(),
          focus("filter"),
          press(),
          click({ memberStatus: "left" }),
          hold(),
          { after: 0, patch: { memberStatus: "active", target: "search" } },
          hold(),
          ...Array.from(guideSearch).map((_, index) => ({
            after: guideTiming.type,
            patch: { searchInput: guideSearch.slice(0, index + 1) },
          })),
          hold({ search: guideSearch, target: "members" }),
          hold(),
          { after: 0, patch: { searchInput: "", search: "", target: "next-page" } },
          press(),
          click({ page: 2, target: "members" }),
          hold(),
        ]);
        break;
      case "revokeRemaining":
        playChanges([
          ...confirm("revoke", "revoke", { authorization: "revoking" }),
          hold({ authorization: "revoked" }),
        ]);
        break;
      case "revokeLast":
        playChanges([
          focus("revoke"),
          press(),
          click({ dialog: "revoke", target: "confirm" }),
          press(),
          click({ dialog: "delete" }),
          // No course state changes until the *second* confirmation is accepted.
          press(),
          click({
            dialog: null,
            target: "status",
            authorization: "revoking",
            workspace: "deleting",
            workspaceAvailable: false,
          }),
          hold(),
          hold({ authorization: "revoked", workspace: "purged", content: null, roster: null }),
        ]);
        break;
    }
  };
  return { step: () => demo, busy, paused, frame, play, togglePause };
}

export type GuidePlayer = ReturnType<typeof createGuidePlayer>;
