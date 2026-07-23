import { Dialog } from "@ark-ui/solid";
import { createSignal, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { Button } from "@/components/ui";
import type { WorkspaceController } from "../createWorkspaceController";

interface Props {
  controller: WorkspaceController;
  sessionAction: { action: "rename" | "delete"; id: string } | null;
  close(): void;
}
export function ManagementDialogs(props: Props) {
  const [name, setName] = createSignal("");
  const [error, setError] = createSignal("");
  const submit = async () => {
    const action = props.sessionAction;
    if (!action) return;
    if (action.action === "delete") {
      if (await props.controller.deleteSession(action.id)) props.close();
      else setError("删除会话失败");
      return;
    }
    const result = await props.controller.renameSession(action.id, name());
    if (result === "renamed") props.close();
    else setError(result === "empty-name" ? "请输入会话名称" : "会话名称最多 80 个字符");
  };
  return (
    <Dialog.Root
      open={Boolean(props.sessionAction)}
      onOpenChange={(details) => !details.open && props.close()}
    >
      <Portal>
        <Dialog.Backdrop class="workspace-drawer-backdrop" />
        <Dialog.Positioner class="workspace-dialog-positioner">
          <Dialog.Content class="workspace-dialog">
            <Dialog.Title>
              {props.sessionAction?.action === "delete" ? "删除会话" : "重命名会话"}
            </Dialog.Title>
            <Show when={props.sessionAction?.action === "rename"}>
              <input
                class="workspace-input mt-3"
                value={name()}
                onInput={(event) => setName(event.currentTarget.value)}
              />
            </Show>
            <Show when={error()}>{(value) => <p role="alert">{value()}</p>}</Show>
            <div class="mt-4 flex justify-end gap-2">
              <Button variant="outline" onClick={props.close}>
                取消
              </Button>
              <Button variant="solid" onClick={() => void submit()}>
                确认
              </Button>
            </div>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
