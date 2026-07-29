import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FileAsset } from "../model";
import { ManagementDialogs } from "./ManagementDialogs";
import { controller, session, workspace } from "./testHelpers";

afterEach(cleanup);

const file: FileAsset = {
  id: "file-1",
  name: "Lecture notes.pdf",
  kind: "pdf",
  sizeBytes: 12,
  category: "document",
  path: "/notes.pdf",
  tags: [],
  status: "ready",
  statusDetail: "",
  parseStatus: "completed",
  enableStatus: "enabled",
  errorMessage: "",
  syncError: "",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  processedAt: "2026-01-01T00:00:00.000Z",
  currentStage: null,
  currentAttempt: null,
  knowledgeBaseId: "kb-1",
  retrievalSelected: true,
  uploadState: "uploaded",
  deleting: false,
};

describe("ManagementDialogs", () => {
  it("renames and deletes sessions through the visible confirmation dialog", async () => {
    const renameSession = vi.fn(async () => "renamed" as const);
    const close = vi.fn();
    const view = render(() => (
      <ManagementDialogs
        controller={controller(workspace(), { renameSession })}
        sessionAction={{ action: "rename", id: "session-1" }}
        close={close}
      />
    ));
    fireEvent.input(screen.getByLabelText("名称"), { target: { value: "Exam review" } });
    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() => expect(renameSession).toHaveBeenCalledWith("session-1", "Exam review"));
    expect(close).toHaveBeenCalledOnce();
    view.unmount();

    let resolveDelete!: (value: { status: "success" }) => void;
    const pendingDelete = new Promise<{ status: "success" }>((resolve) => {
      resolveDelete = resolve;
    });
    const deleteSession = vi.fn(() => pendingDelete);
    const deleteClose = vi.fn();
    render(() => (
      <ManagementDialogs
        controller={controller(workspace({ sessions: [session()], activeSessionId: "session-1" }), {
          deleteSession,
        })}
        sessionAction={{ action: "delete", id: "session-1" }}
        close={deleteClose}
      />
    ));
    expect(screen.getByText(/Planning session/)).toBeTruthy();
    expect(screen.getByText(/Card 仍会保留/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "取消" }).className).toContain(
      "workspace-dialog-cancel",
    );
    const confirm = screen.getByRole("button", { name: "永久删除" });
    expect(confirm.className).toContain("workspace-dialog-confirm-danger");
    fireEvent.click(confirm);
    expect(await screen.findByRole("button", { name: "永久删除中" })).toHaveProperty(
      "disabled",
      true,
    );
    fireEvent.click(confirm);
    expect(deleteSession).toHaveBeenCalledOnce();
    resolveDelete({ status: "success" });
    await waitFor(() => expect(deleteClose).toHaveBeenCalledOnce());

    cleanup();
    const busyDelete = vi.fn(async () => ({ status: "busy" as const }));
    render(() => (
      <ManagementDialogs
        controller={controller(workspace({ sessions: [session()] }), {
          deleteSession: busyDelete,
        })}
        sessionAction={{ action: "delete", id: "session-1" }}
        close={vi.fn()}
      />
    ));
    fireEvent.click(screen.getByRole("button", { name: "永久删除" }));
    expect((await screen.findByRole("alert")).textContent).toBe("请先停止生成，再重试永久删除。");
    expect(screen.getByRole("alert").className).toContain("text-red-600");
    expect(busyDelete).toHaveBeenCalledWith("session-1");
  });

  it("clears a deletion error before opening another session action", async () => {
    const [sessionAction, setSessionAction] = createSignal<{
      action: "delete";
      id: string;
    } | null>({ action: "delete", id: "session-1" });
    const deleteSession = vi.fn(async () => ({ status: "busy" as const }));
    render(() => (
      <ManagementDialogs
        controller={controller(workspace({ sessions: [session()] }), { deleteSession })}
        sessionAction={sessionAction()}
        close={() => setSessionAction(null)}
      />
    ));

    fireEvent.click(screen.getByRole("button", { name: "永久删除" }));
    expect((await screen.findByRole("alert")).textContent).toBe("请先停止生成，再重试永久删除。");
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    setSessionAction({ action: "delete", id: "session-2" });

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it.each([
    ["empty-name", "请输入会话名称"],
    ["name-too-long", "会话名称最多 80 个字符"],
  ] as const)("shows rename validation for %s", async (result, message) => {
    render(() => (
      <ManagementDialogs
        controller={controller(workspace(), { renameSession: vi.fn(async () => result) })}
        sessionAction={{ action: "rename", id: "session-1" }}
        close={vi.fn()}
      />
    ));
    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    expect((await screen.findByRole("alert")).textContent).toBe(message);
  });

  it("creates a FAQ knowledge base from the entered public fields", async () => {
    const createKnowledgeBase = vi.fn(async () => true);
    const close = vi.fn();
    render(() => (
      <ManagementDialogs
        controller={controller(workspace(), { createKnowledgeBase })}
        sessionAction={null}
        knowledgeBaseAction={{ action: "create", workspaceId: "workspace-1" }}
        close={close}
      />
    ));
    fireEvent.input(screen.getByLabelText("名称"), { target: { value: "Course FAQ" } });
    fireEvent.input(screen.getByLabelText("描述"), { target: { value: "Common questions" } });
    fireEvent.change(screen.getByLabelText("类型"), { target: { value: "faq" } });
    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() =>
      expect(createKnowledgeBase).toHaveBeenCalledWith({
        name: "Course FAQ",
        description: "Common questions",
        type: "faq",
      }),
    );
    expect(close).toHaveBeenCalledOnce();
  });

  it("prefills an existing knowledge base and reports update failures", async () => {
    const updateKnowledgeBase = vi.fn(async () => false);
    const current = workspace({
      knowledgeBases: [
        {
          id: "kb-1",
          name: "Existing base",
          description: "Old description",
          type: "faq",
          is_pinned: false,
        },
      ],
      knowledgeBaseError: "Server rejected the update",
    });
    render(() => (
      <ManagementDialogs
        controller={controller(current, { updateKnowledgeBase })}
        sessionAction={null}
        knowledgeBaseAction={{ action: "edit", workspaceId: "workspace-1", id: "kb-1" }}
        close={vi.fn()}
      />
    ));
    expect(screen.getByLabelText("名称")).toHaveProperty("value", "Existing base");
    expect(screen.queryByLabelText("类型")).toBeNull();
    fireEvent.input(screen.getByLabelText("名称"), { target: { value: "Updated base" } });
    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Server rejected the update");
    expect(updateKnowledgeBase).toHaveBeenCalledWith("kb-1", {
      name: "Updated base",
      description: "Old description",
    });
  });

  it("describes and performs destructive knowledge-base deletion", async () => {
    const deleteKnowledgeBase = vi.fn(async () => true);
    const close = vi.fn();
    render(() => (
      <ManagementDialogs
        controller={controller(workspace(), { deleteKnowledgeBase })}
        sessionAction={null}
        knowledgeBaseAction={{ action: "delete", workspaceId: "workspace-1", id: "kb-1" }}
        close={close}
      />
    ));
    expect(screen.getByText(/此操作无法撤销/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() => expect(deleteKnowledgeBase).toHaveBeenCalledWith("kb-1"));
    expect(close).toHaveBeenCalledOnce();
  });

  it("shows file identity, progress, and controller failure feedback", async () => {
    let finish!: (value: boolean) => void;
    const deletion = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    const deleteKnowledgeFile = vi.fn(() => deletion);
    const close = vi.fn();
    const current = workspace({ fileError: "File is still in use" });
    render(() => (
      <ManagementDialogs
        controller={controller(current, { deleteKnowledgeFile })}
        sessionAction={null}
        fileAction={file}
        close={close}
      />
    ));
    expect(screen.getByText(/Lecture notes\.pdf/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    expect(await screen.findByRole("button", { name: "删除中" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "取消" })).toHaveProperty("disabled", true);
    finish(false);
    expect((await screen.findByRole("alert")).textContent).toBe("File is still in use");
    expect(close).not.toHaveBeenCalled();
  });
});
