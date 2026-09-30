import { createListCollection, Select } from "@ark-ui/solid";
import { Check, ChevronDown, RotateCcw, Users } from "lucide-solid";
import { createMemo, createSignal, For, Show } from "solid-js";
import { Portal } from "solid-js/web";
import type { Workspace } from "../model";
import type { WorkspaceController } from "../workspaceControllerTypes";

interface Props {
  controller: WorkspaceController;
  onWorkspaceSelected(): void;
  onManage(): void;
}

type WorkspaceOption = Pick<Workspace, "id" | "name" | "description" | "role">;

const roleLabel = (role: string) =>
  ({ owner: "所有者", admin: "管理员", contributor: "贡献者", viewer: "只读" })[role] ?? role;

export function WorkspaceSwitcher(props: Props) {
  const [failedWorkspaceId, setFailedWorkspaceId] = createSignal<string | null>(null);
  const options = createMemo<WorkspaceOption[]>(() =>
    props.controller.state.workspaces.map(({ id, name, description, role }) => ({
      id,
      name,
      description,
      role,
    })),
  );
  const collection = createMemo(() =>
    createListCollection({
      items: options(),
      itemToString: (item) => item.name,
      itemToValue: (item) => item.id,
    }),
  );
  const activeWorkspace = () => props.controller.activeWorkspace();
  const isBusy = () =>
    props.controller.state.workspaceStatus === "loading" ||
    props.controller.state.workspaceStatus === "switching";

  const switchTo = async (workspaceId: string) => {
    setFailedWorkspaceId(null);
    const switched = await props.controller.selectWorkspace(workspaceId);
    if (switched) {
      props.onWorkspaceSelected();
      return;
    }
    if (props.controller.state.workspaceStatus === "error") setFailedWorkspaceId(workspaceId);
  };

  return (
    <div class="workspace-switcher-region">
      <div class="workspace-switcher-row">
        <Show
          when={props.controller.state.authMethod !== "lti"}
          fallback={
            <span class="workspace-switcher-trigger workspace-switcher-readonly">
              <span class="workspace-switcher-value">
                <span>{activeWorkspace()?.name ?? "没有可用工作区"}</span>
                <Show when={activeWorkspace()}>
                  {(workspace) => (
                    <small class="workspace-switcher-role">{roleLabel(workspace().role)}</small>
                  )}
                </Show>
              </span>
            </span>
          }
        >
          <Select.Root
            collection={collection()}
            value={
              props.controller.state.activeWorkspaceId
                ? [props.controller.state.activeWorkspaceId]
                : []
            }
            disabled={isBusy() || options().length === 0}
            positioning={{ sameWidth: true }}
            onValueChange={(details) => {
              const workspaceId = details.value[0];
              if (workspaceId && workspaceId !== props.controller.state.activeWorkspaceId)
                void switchTo(workspaceId);
            }}
          >
            <Select.Label class="sr-only">工作区</Select.Label>
            <Select.Control>
              <Select.Trigger class="workspace-switcher-trigger" aria-label="工作区">
                <span class="workspace-switcher-value">
                  <Select.ValueText placeholder={isBusy() ? "正在加载工作区" : "没有可用工作区"} />
                  <Show when={activeWorkspace()}>
                    {(workspace) => (
                      <small class="workspace-switcher-role">{roleLabel(workspace().role)}</small>
                    )}
                  </Show>
                </span>
                <ChevronDown class="workspace-switcher-chevron" size={16} aria-hidden="true" />
              </Select.Trigger>
            </Select.Control>
            <Select.HiddenSelect />
            <Portal>
              <Select.Positioner class="workspace-switcher-positioner">
                <Select.Content class="workspace-switcher-content">
                  <For each={options()}>
                    {(item) => (
                      <Select.Item class="workspace-switcher-item" item={item}>
                        <span class="workspace-switcher-item-copy">
                          <Select.ItemText>{item.name}</Select.ItemText>
                          <Show when={item.description}>
                            <small>{item.description}</small>
                          </Show>
                        </span>
                        <span class="workspace-switcher-item-role">{roleLabel(item.role)}</span>
                        <Select.ItemIndicator class="workspace-switcher-item-indicator">
                          <Check size={14} aria-hidden="true" />
                        </Select.ItemIndicator>
                      </Select.Item>
                    )}
                  </For>
                </Select.Content>
              </Select.Positioner>
            </Portal>
          </Select.Root>
          <button
            class="workspace-manage-trigger"
            type="button"
            aria-label="打开工作区管理"
            onClick={props.onManage}
          >
            <Users size={16} aria-hidden="true" />
            <span>管理</span>
          </button>
        </Show>
      </div>
      <Show
        when={props.controller.state.authMethod !== "lti" && props.controller.state.workspaceError}
      >
        {(error) => (
          <div class="workspace-switcher-error" role="alert">
            <span>{error()}</span>
            <Show when={props.controller.state.authMethod !== "lti" && failedWorkspaceId()}>
              {(workspaceId) => (
                <button type="button" onClick={() => void switchTo(workspaceId())}>
                  <RotateCcw size={12} aria-hidden="true" />
                  重试
                </button>
              )}
            </Show>
          </div>
        )}
      </Show>
      <Show
        when={
          !options().length &&
          props.controller.state.workspaceStatus === "idle" &&
          props.controller.state.tenantRequired
        }
      >
        <p class="workspace-switcher-empty">请先在 WeKnora 中创建或加入工作区</p>
      </Show>
    </div>
  );
}
