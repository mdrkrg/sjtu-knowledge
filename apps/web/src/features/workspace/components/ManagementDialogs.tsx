import { Dialog } from "@ark-ui/solid";
import { createEffect, createSignal, Show } from "solid-js";
import { Button } from "@/components/ui";
import type { WorkspaceController } from "../createWorkspaceController";

interface ManagementDialogsProps {
  controller: WorkspaceController;
  workspaceAction: "create" | "rename" | "delete" | null;
  sessionAction: { action: "rename" | "delete"; id: string } | null;
  close(): void;
}

export function ManagementDialogs(props: ManagementDialogsProps) {
  const [name, setName] = createSignal("");
  const [error, setError] = createSignal("");
  createEffect(() => {
    if (props.workspaceAction === "rename") setName(props.controller.activeWorkspace()?.name ?? "");
    else if (props.sessionAction?.action === "rename")
      setName(
        props.controller
          .activeWorkspace()
          ?.sessions.find((session) => session.id === props.sessionAction?.id)?.title ?? "",
      );
    else setName("");
    setError("");
  });
  const submitWorkspace = async () => {
    if (props.workspaceAction === "create") {
      const result = await props.controller.createWorkspace(name());
      if (result.status === "created") return props.close();
      setError(
        result.status === "empty-name"
          ? "请输入 Workspace 名称"
          : result.status === "name-too-long"
            ? "Workspace 名称最多 60 个字符"
            : "已存在同名 Workspace",
      );
      return;
    }
    if (props.workspaceAction === "rename") {
      const result = await props.controller.renameWorkspace(
        props.controller.state.activeWorkspaceId,
        name(),
      );
      if (result === "renamed") return props.close();
      setError(
        result === "empty-name"
          ? "请输入 Workspace 名称"
          : result === "name-too-long"
            ? "Workspace 名称最多 60 个字符"
            : "已存在同名 Workspace",
      );
      return;
    }
    if (props.workspaceAction === "delete") {
      if (await props.controller.deleteWorkspace(props.controller.state.activeWorkspaceId))
        props.close();
    }
  };
  const submitSession = async () => {
    const session = props.sessionAction;
    if (!session) return;
    if (session.action === "delete") {
      if (await props.controller.deleteSession(session.id)) props.close();
      else setError("删除会话失败");
      return;
    }
    const result = await props.controller.renameSession(session.id, name());
    if (result === "renamed") return props.close();
    setError(result === "empty-name" ? "请输入会话名称" : "会话名称最多 80 个字符");
  };
  const title = () =>
    props.workspaceAction === "create"
      ? "新建 Workspace"
      : props.workspaceAction === "rename"
        ? "重命名 Workspace"
        : props.workspaceAction === "delete"
          ? "删除 Workspace"
          : props.sessionAction?.action === "rename"
            ? "重命名会话"
            : "删除会话";
  const destructive = () =>
    props.workspaceAction === "delete" || props.sessionAction?.action === "delete";
  return (
    <Dialog.Root
      open={Boolean(props.workspaceAction || props.sessionAction)}
      onOpenChange={(details) => {
        if (!details.open) props.close();
      }}
    >
      <Dialog.Backdrop class="fixed inset-0 bg-slate-950/35" />
      <Dialog.Positioner class="fixed inset-0 grid place-items-center p-4">
        <Dialog.Content class="w-full max-w-md rounded-xl bg-white p-5 shadow-xl">
          <Dialog.Title class="text-lg font-semibold">{title()}</Dialog.Title>
          <Show
            when={destructive()}
            fallback={
              <>
                <label class="mt-4 block text-sm font-medium" for="management-name">
                  名称
                </label>
                <input
                  id="management-name"
                  class="workspace-input mt-1"
                  value={name()}
                  onInput={(event) => setName(event.currentTarget.value)}
                />
                <Show when={error()}>
                  <p role="alert" class="mt-2 text-sm text-rose-700">
                    {error()}
                  </p>
                </Show>
              </>
            }
          >
            <p class="mt-3 text-sm text-slate-600">
              {props.workspaceAction === "delete"
                ? "删除后将移除该 Workspace 的模拟文件、会话和上传队列。"
                : "删除后将移除该会话的全部模拟消息。"}
            </p>
          </Show>
          <div class="mt-5 flex justify-end gap-2">
            <Button variant="outline" onClick={props.close}>
              取消
            </Button>
            <Button
              variant={destructive() ? "solid" : "solid"}
              onClick={() => (props.workspaceAction ? submitWorkspace() : submitSession())}
            >
              {destructive() ? "删除" : "保存"}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Positioner>
    </Dialog.Root>
  );
}
