import { Dialog } from "@ark-ui/solid";
import { createSignal, For, Show } from "solid-js";
import { Button } from "@/components/ui";
import type { WorkspaceController } from "../createWorkspaceController";

export function WorkspaceAccessDialog(props: {
  controller: WorkspaceController;
  open: boolean;
  close(): void;
}) {
  const [query, setQuery] = createSignal("");
  const [results, setResults] = createSignal<{ id: string; username: string; email: string }[]>([]);
  const [error, setError] = createSignal("");
  const search = async () => {
    if (!query().trim()) return setResults([]);
    try {
      setResults(await props.controller.searchWorkspaceUsers(query()));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "搜索失败");
    }
  };
  return (
    <Dialog.Root open={props.open} onOpenChange={(details) => !details.open && props.close()}>
      <Dialog.Backdrop class="workspace-dialog-backdrop" />
      <Dialog.Positioner class="workspace-dialog-positioner">
        <Dialog.Content class="workspace-dialog-content">
          <Dialog.Title>协作权限</Dialog.Title>
          <div class="mt-3 flex gap-2">
            <input
              aria-label="搜索用户"
              class="workspace-input"
              value={query()}
              onInput={(event) => setQuery(event.currentTarget.value)}
            />
            <Button onClick={search}>搜索</Button>
          </div>
          <Show when={error()}>
            <p role="alert">{error()}</p>
          </Show>
          <For each={results()}>
            {(user) => (
              <div class="mt-2 flex items-center justify-between">
                <span>
                  {user.username} · {user.email}
                </span>
                <div class="flex gap-2">
                  <Button
                    onClick={async () => {
                      if (!(await props.controller.grantWorkspaceAccess(user.id, "viewer")))
                        setError("授权失败");
                    }}
                  >
                    授予只读
                  </Button>
                  <Button
                    onClick={async () => {
                      if (!(await props.controller.grantWorkspaceAccess(user.id, "editor")))
                        setError("授权失败");
                    }}
                  >
                    授予读写
                  </Button>
                </div>
              </div>
            )}
          </For>
          <Button class="mt-3" onClick={() => void props.controller.loadWorkspaceMembers()}>
            刷新成员
          </Button>
          <For each={props.controller.activeWorkspace()?.members ?? []}>
            {(member) => (
              <div class="mt-2 flex items-center justify-between">
                <span>
                  {member.username} · {member.role}
                </span>
                <Show when={member.role !== "owner"}>
                  <div class="flex gap-2">
                    <Button
                      onClick={async () => {
                        if (
                          !(await props.controller.updateWorkspaceAccess(
                            member.user_id,
                            member.role === "viewer" ? "editor" : "viewer",
                          ))
                        )
                          setError("更新失败");
                      }}
                    >
                      {member.role === "viewer" ? "设为读写" : "设为只读"}
                    </Button>
                    <Button
                      onClick={async () => {
                        if (!(await props.controller.removeWorkspaceAccess(member.user_id)))
                          setError("移除失败");
                      }}
                    >
                      移除
                    </Button>
                  </div>
                </Show>
              </div>
            )}
          </For>
          <Button class="mt-4" variant="outline" onClick={props.close}>
            关闭
          </Button>
        </Dialog.Content>
      </Dialog.Positioner>
    </Dialog.Root>
  );
}
