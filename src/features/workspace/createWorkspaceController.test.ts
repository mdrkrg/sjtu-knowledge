import { afterEach, describe, expect, it, vi } from "vitest";
import { createWorkspaceController } from "./createWorkspaceController";

const controllers: ReturnType<typeof createWorkspaceController>[] = [];
const createController = () => {
  const controller = createWorkspaceController();
  controllers.push(controller);
  return controller;
};
afterEach(() => {
  for (const controller of controllers.splice(0)) controller.dispose();
  vi.useRealTimers();
});

describe("createWorkspaceController", () => {
  it("isolates workspace sessions and validates lifecycle names", () => {
    const controller = createController();
    expect(controller.createWorkspace(" ")).toEqual({ status: "empty-name" });
    expect(controller.createWorkspace("se2303-01 软件工程")).toEqual({ status: "duplicate-name" });
    const created = controller.createWorkspace("算法复习");
    expect(created.status).toBe("created");
    if (created.status !== "created") throw new Error("expected workspace");
    expect(controller.activeWorkspace()?.name).toBe("算法复习");
    expect(controller.activeSession()?.title).toBe("新对话");
    expect(controller.selectWorkspace("workspace-1")).toBe(true);
    expect(controller.activeWorkspace()?.sessions[0].title).toBe("本周检索编排总结");
    expect(controller.deleteWorkspace(created.id)).toBe("deleted");
  });

  it("creates independent workflow sessions and keeps delayed reply scoped", () => {
    vi.useFakeTimers();
    const controller = createController();
    const quiz = controller.createSession("quiz");
    expect(controller.activeSession()?.id).toBe(quiz);
    expect(controller.activeSession()?.messages).toHaveLength(1);
    const pending = controller.createSession("blank");
    controller.setDraft("解释 检索编排");
    expect(controller.sendMessage()).toBe(true);
    expect(controller.selectWorkspace("workspace-2")).toBe(true);
    vi.advanceTimersByTime(500);
    expect(controller.selectWorkspace("workspace-1")).toBe(true);
    expect(controller.activeSession()?.id).toBe(pending);
    expect(controller.activeSession()?.messages).toHaveLength(2);
    expect(controller.selectSession(quiz)).toBe(true);
    expect(controller.activeSession()?.messages).toHaveLength(1);
  });

  it("generates references only for referenced resolvable files", () => {
    vi.useFakeTimers();
    const controller = createController();
    const sessionId = controller.createSession("blank");
    controller.setDraft("解释检索编排");
    controller.sendMessage();
    vi.advanceTimersByTime(500);
    const answer = controller.activeSession()?.messages.at(-1);
    expect(answer?.references).toHaveLength(3);
    expect(controller.activateReference(answer?.id ?? "", answer?.references?.[1].id ?? "")).toBe(
      true,
    );
    expect(controller.state.activeReference?.sessionId).toBe(sessionId);
    const referenced = controller.activeWorkspace()?.referencedFileIds.slice() ?? [];
    for (const id of referenced) controller.toggleFileReference(id);
    controller.setDraft("没有引用");
    controller.sendMessage();
    vi.advanceTimersByTime(500);
    expect(controller.activeSession()?.messages.at(-1)?.references).toBeUndefined();
  });

  it("progresses, approves, retries, and syncs mock work", () => {
    vi.useFakeTimers();
    const controller = createController();
    const accepted = controller.addUploads([
      new File(["x"], "lecture.pdf", { type: "application/pdf" }),
    ]);
    expect(accepted.accepted).toHaveLength(1);
    expect(
      controller.addUploads([new File(["x"], "lecture.pdf", { type: "application/pdf" })])
        .rejected[0].reason,
    ).toBe("duplicate");
    vi.advanceTimersByTime(900);
    const upload = controller.activeWorkspace()?.uploads[0];
    expect(upload?.status).toBe("review");
    expect(controller.approveUpload(upload?.id ?? "")).toMatch(/^file-/);
    expect(controller.retryFile("file-3")).toBe(true);
    expect(controller.syncWorkspace()).toBe(true);
    expect(controller.syncWorkspace()).toBe(false);
    vi.advanceTimersByTime(700);
    expect(controller.activeWorkspace()?.files.find((file) => file.id === "file-3")?.status).toBe(
      "ready",
    );
    expect(controller.activeWorkspace()?.lastSyncedLabel).toBe("刚刚同步");
  });
});
