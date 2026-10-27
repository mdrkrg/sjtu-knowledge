import { Dialog } from "@ark-ui/solid";
import { createEffect, createSignal, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { Button } from "@/components/ui";
import { knowledgeBaseTypeLabel } from "../labels";
import type { FileAsset } from "../model";
import type { WorkspaceController } from "../workspaceControllerTypes";

interface Props {
  controller: WorkspaceController;
  sessionAction: { action: "rename" | "delete"; id: string } | null;
  knowledgeBaseAction?: {
    action: "create" | "edit" | "delete";
    workspaceId: string;
    id?: string;
  } | null;
  fileAction?: FileAsset | null;
  close(): void;
}
export function ManagementDialogs(props: Props) {
  const [name, setName] = createSignal("");
  const [description, setDescription] = createSignal("");
  const [type, setType] = createSignal<"document" | "faq">("document");
  const [deletingFile, setDeletingFile] = createSignal(false);
  const [deletingSession, setDeletingSession] = createSignal(false);
  const [error, setError] = createSignal("");
  createEffect(() => {
    const action = props.knowledgeBaseAction;
    if (!action) return;
    const base = action.id
      ? props.controller.activeWorkspace()?.knowledgeBases.find((item) => item.id === action.id)
      : undefined;
    setName(base?.name ?? "");
    setDescription(base?.description ?? "");
    setType(base?.type ?? "document");
    setError("");
  });
  createEffect(() => {
    if (!props.fileAction) return;
    setError("");
  });
  createEffect(() => {
    props.sessionAction;
    setError("");
  });
  const saving = () => props.controller.activeWorkspace()?.knowledgeBaseMutationStatus === "saving";
  const sessionTitle = () =>
    props.controller
      .activeWorkspace()
      ?.sessions.find((session) => session.id === props.sessionAction?.id)?.title ?? "此会话";
  const submit = async () => {
    const fileAction = props.fileAction;
    if (fileAction) {
      setDeletingFile(true);
      try {
        if (await props.controller.deleteKnowledgeFile(fileAction.id)) props.close();
        else setError(props.controller.activeWorkspace()?.fileError || "删除文件失败。");
      } finally {
        setDeletingFile(false);
      }
      return;
    }
    const kbAction = props.knowledgeBaseAction;
    if (kbAction) {
      const ok =
        kbAction.action === "create"
          ? await props.controller.createKnowledgeBase({
              name: name(),
              description: description(),
              type: type(),
            })
          : kbAction.action === "edit" && kbAction.id
            ? await props.controller.updateKnowledgeBase(kbAction.id, {
                name: name(),
                description: description(),
              })
            : kbAction.id
              ? await props.controller.deleteKnowledgeBase(kbAction.id)
              : false;
      if (ok) props.close();
      else
        setError(
          props.controller.activeWorkspace()?.knowledgeBaseError || "课程知识空间操作失败。",
        );
      return;
    }
    const action = props.sessionAction;
    if (!action) return;
    if (action.action === "delete") {
      setDeletingSession(true);
      try {
        const result = await props.controller.deleteSession(action.id);
        if (result.status === "success") props.close();
        else if (result.status === "busy") setError("请先停止生成，再重试永久删除。");
        else if (result.status === "not-found") setError("会话不存在或已被删除。");
        else setError("删除会话失败，请重试。");
      } finally {
        setDeletingSession(false);
      }
      return;
    }
    const result = await props.controller.renameSession(action.id, name());
    if (result === "renamed") props.close();
    else setError(result === "empty-name" ? "请输入会话名称" : "会话名称最多 80 个字符");
  };
  const kbAction = () => props.knowledgeBaseAction;
  const isDestructive = () =>
    Boolean(props.fileAction) ||
    props.sessionAction?.action === "delete" ||
    kbAction()?.action === "delete";
  const isKnowledgeBase = () => Boolean(kbAction());
  const title = () => {
    const action = kbAction()?.action;
    if (action === "create") return "新建课程知识空间";
    if (action === "edit") return "编辑课程知识空间";
    if (action === "delete") return "删除课程知识空间";
    if (props.fileAction) return "删除文件";
    return props.sessionAction?.action === "delete" ? "删除会话" : "重命名会话";
  };
  return (
    <Dialog.Root
      open={Boolean(props.sessionAction || kbAction() || props.fileAction)}
      onOpenChange={(details) =>
        !details.open && !saving() && !deletingFile() && !deletingSession() && props.close()
      }
    >
      <Portal>
        <Dialog.Backdrop class="workspace-drawer-backdrop" />
        <Dialog.Positioner class="workspace-dialog-positioner">
          <Dialog.Content class="workspace-dialog">
            <Dialog.Title>{title()}</Dialog.Title>
            <Show
              when={isKnowledgeBase() && kbAction()?.action !== "delete"}
              fallback={
                <Show when={props.sessionAction?.action === "rename"}>
                  <label class="mt-3 block">
                    名称
                    <input
                      class="workspace-input mt-1"
                      value={name()}
                      onInput={(event) => setName(event.currentTarget.value)}
                    />
                  </label>
                </Show>
              }
            >
              <label class="mt-3 block">
                名称
                <input
                  class="workspace-input mt-1"
                  value={name()}
                  onInput={(event) => setName(event.currentTarget.value)}
                />
              </label>
              <label class="mt-3 block">
                描述
                <textarea
                  class="workspace-input mt-1"
                  value={description()}
                  onInput={(event) => setDescription(event.currentTarget.value)}
                />
              </label>
              <Show when={kbAction()?.action === "create"}>
                <label class="mt-3 block">
                  类型
                  <select
                    class="workspace-input mt-1"
                    value={type()}
                    onChange={(event) => setType(event.currentTarget.value as "document" | "faq")}
                  >
                    <option value="document">{knowledgeBaseTypeLabel("document")}</option>
                    <option value="faq">{knowledgeBaseTypeLabel("faq")}</option>
                  </select>
                </label>
              </Show>
            </Show>
            <Show when={props.sessionAction?.action === "delete"}>
              <p class="mt-3">
                永久删除“{sessionTitle()}”及其全部会话记录？由此会话保存的卡片
                仍会保留，但对话来源将不可用。此操作无法撤销。
              </p>
            </Show>
            <Show when={kbAction()?.action === "delete"}>
              <p class="mt-3">删除课程知识空间后，其中的资料可能同时被删除。此操作无法撤销。</p>
            </Show>
            <Show when={props.fileAction}>
              {(file) => (
                <p class="mt-3">
                  {file().status === "processing"
                    ? `删除“${file().name}”将停止处理并删除文件。此操作无法撤销。`
                    : `删除“${file().name}”及其索引后，该文件将不再参与检索。此操作无法撤销。`}
                </p>
              )}
            </Show>
            <Show when={error()}>
              {(value) => (
                <p class="text-sm text-red-600" role="alert">
                  {value()}
                </p>
              )}
            </Show>
            <div class="mt-4 flex justify-end gap-2">
              <Button
                variant="outline"
                class="workspace-dialog-cancel"
                disabled={saving() || deletingFile() || deletingSession()}
                onClick={props.close}
              >
                取消
              </Button>
              <Button
                variant="solid"
                class={
                  isDestructive() ? "workspace-dialog-confirm-danger" : "workspace-dialog-confirm"
                }
                disabled={saving() || deletingFile() || deletingSession()}
                onClick={() => void submit()}
              >
                {deletingFile()
                  ? "删除中"
                  : deletingSession()
                    ? "永久删除中"
                    : saving()
                      ? "保存中"
                      : props.sessionAction?.action === "delete"
                        ? "永久删除"
                        : "确认"}
              </Button>
            </div>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
