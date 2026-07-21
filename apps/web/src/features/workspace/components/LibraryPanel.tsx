import { FileUpload, Menu, Tabs } from "@ark-ui/solid";
import {
  ChevronDown,
  ChevronRight,
  FileText,
  FileUp,
  Folder,
  FolderPlus,
  GitFork,
  ListChecks,
  MoreHorizontal,
  Plus,
  Trash2,
  Upload,
  X,
  Zap,
} from "lucide-solid";
import { createSignal, For, Show } from "solid-js";
import { Button } from "@/components/ui";
import type { WorkspaceController } from "../createWorkspaceController";
import type { UploadMetadataPatch } from "../model";

interface LibraryPanelProps {
  controller: WorkspaceController;
  fileSearch: string;
  uploadErrors: { name: string; reason: "unsupported-type" | "duplicate" }[];
  setFileSearch(value: string): void;
  setUploadErrors(errors: { name: string; reason: "unsupported-type" | "duplicate" }[]): void;
  onManage(action: "create" | "rename" | "delete" | "access"): void;
  onSessionManage(action: "rename" | "delete", id: string): void;
}

export function LibraryPanel(props: LibraryPanelProps) {
  const [uploadOpen, setUploadOpen] = createSignal(false);
  const [expandedKnowledgeBases, setExpandedKnowledgeBases] = createSignal<ReadonlySet<string>>(
    new Set(),
  );
  const workspace = () => props.controller.activeWorkspace();
  const normalizedSearch = () => props.fileSearch.trim().toLowerCase();
  const files = () => {
    const search = normalizedSearch();
    return (
      workspace()?.files.filter((file) =>
        [file.name, file.kind, ...file.tags].join(" ").toLowerCase().includes(search),
      ) ?? []
    );
  };
  const groups = () => {
    const searchActive = Boolean(normalizedSearch());
    const matchingFiles = files();
    return (workspace()?.knowledgeBases ?? [])
      .map((directory) => ({
        directory,
        files: matchingFiles.filter((file) => file.knowledgeBaseId === directory.id),
      }))
      .filter((group) => !searchActive || group.files.length > 0);
  };
  const toggleKnowledgeBase = (id: string) =>
    setExpandedKnowledgeBases((expanded) => {
      const next = new Set(expanded);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const updateMetadata = (id: string, patch: UploadMetadataPatch) =>
    props.controller.updateUploadMetadata(id, patch);

  return (
    <aside class="workspace-card min-h-0 flex flex-col">
      <header class="workspace-library-header">
        <div class="workspace-panel-title">
          <h2>左侧工作区</h2>
          <div class="workspace-panel-actions">
            <Button variant="outline" size="sm" onClick={() => props.onManage("create")}>
              <FolderPlus size={16} />
              新建工作区
            </Button>
            <Show when={props.controller.canWriteWorkspace()}>
              <Button
                variant="outline"
                size="sm"
                aria-label="上传资料"
                aria-expanded={uploadOpen()}
                onClick={() => setUploadOpen(!uploadOpen())}
              >
                <FileUp size={16} />
              </Button>
            </Show>
          </div>
        </div>
        <label class="mt-3 block text-xs font-medium" for="workspace-select">
          工作区
        </label>
        <select
          id="workspace-select"
          class="workspace-input mt-1"
          value={props.controller.state.activeWorkspaceId}
          onChange={(event) => {
            props.controller.selectWorkspace(event.currentTarget.value);
            props.setFileSearch("");
          }}
        >
          <For each={props.controller.state.workspaces}>
            {(item) => <option value={item.id}>{item.name}</option>}
          </For>
        </select>
        <div class="mt-3 flex items-center justify-between gap-2">
          <div class="flex gap-2">
            <Show when={props.controller.canManageWorkspace()}>
              <Button variant="outline" size="sm" onClick={() => props.onManage("rename")}>
                重命名
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={props.controller.state.workspaces.length === 1}
                onClick={() => props.onManage("delete")}
              >
                删除
              </Button>
              <Button variant="outline" size="sm" onClick={() => props.onManage("access")}>
                协作权限
              </Button>
            </Show>
          </div>
          <span class="workspace-status">
            {props.controller.activeWorkspace()?.myRole === "viewer"
              ? "只读"
              : props.controller.activeWorkspace()?.myRole === "editor"
                ? "读写"
                : "所有者"}
          </span>
        </div>
      </header>
      <Show when={props.controller.canWriteWorkspace() && uploadOpen()}>
        <section class="workspace-upload-panel" aria-label="批量导入">
          <div class="workspace-panel-title">
            <div>
              <h3>批量导入</h3>
              <p>多文件上传到当前工作区</p>
            </div>
            <Button
              variant="plain"
              size="sm"
              aria-label="关闭上传"
              onClick={() => setUploadOpen(false)}
            >
              <X size={16} />
            </Button>
          </div>
          <FileUpload.Root
            maxFiles={20}
            accept={{
              "application/pdf": [".pdf"],
              "application/vnd.ms-powerpoint": [".ppt"],
              "application/vnd.openxmlformats-officedocument.presentationml.presentation": [
                ".pptx",
              ],
              "application/msword": [".doc"],
              "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],
              "text/markdown": [".md"],
            }}
            onFileAccept={(details) =>
              props.setUploadErrors(props.controller.addUploads(details.files).rejected)
            }
          >
            <FileUpload.Dropzone class="workspace-dropzone">
              <FileUpload.HiddenInput />
              <Upload size={20} />
              <p class="font-medium">选择文件或拖拽到此处</p>
              <p class="text-xs text-slate-500">PDF · PPT · PPTX · DOC · DOCX · Markdown</p>
              <FileUpload.Trigger class="workspace-trigger">选择文件</FileUpload.Trigger>
            </FileUpload.Dropzone>
          </FileUpload.Root>
          <Show when={props.uploadErrors.length}>
            <ul role="alert" class="rounded-lg bg-rose-50 p-3 text-xs text-rose-700">
              <For each={props.uploadErrors}>
                {(error) => (
                  <li>
                    {error.name}：
                    {error.reason === "duplicate" ? "文件已在上传队列中" : "不支持的文件类型"}
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </section>
      </Show>
      <Tabs.Root
        value={props.controller.state.sidebarView}
        onValueChange={(details) =>
          props.controller.setSidebarView(details.value as "files" | "sessions")
        }
        class="min-h-0 flex flex-1 flex-col"
      >
        <Tabs.List class="m-3 grid grid-cols-2 rounded-lg bg-slate-100 p-1">
          <Tabs.Trigger class="workspace-tab" value="files">
            文件
          </Tabs.Trigger>
          <Tabs.Trigger class="workspace-tab" value="sessions">
            会话
          </Tabs.Trigger>
        </Tabs.List>
        <div class="min-h-0 flex-1 overflow-y-auto p-3 pt-0">
          <Tabs.Content value="files" class="space-y-3">
            <div class="workspace-file-tools">
              <div>
                <h3>显示 {files().length} 个文件</h3>
                <p>当前工作区资料</p>
              </div>
            </div>
            <input
              id="file-search"
              class="workspace-input workspace-file-search"
              aria-label="搜索文件"
              value={props.fileSearch}
              placeholder="搜索标题、标签、类型"
              onInput={(event) => props.setFileSearch(event.currentTarget.value)}
            />
            <For each={workspace()?.uploads ?? []}>
              {(upload) => (
                <article class="workspace-row block">
                  <div class="flex justify-between gap-2">
                    <p class="truncate font-medium">{upload.name}</p>
                    <Show when={upload.status !== "indexed"}>
                      <Button
                        variant="subtle"
                        size="sm"
                        aria-label={`移除 ${upload.name}`}
                        onClick={() => props.controller.removeUpload(upload.id)}
                      >
                        <Trash2 size={14} />
                      </Button>
                    </Show>
                  </div>
                  <div
                    class="mt-2 h-2 overflow-hidden rounded bg-slate-100"
                    role="progressbar"
                    aria-valuenow={upload.progress}
                    aria-valuemin="0"
                    aria-valuemax="100"
                  >
                    <div
                      class="h-full bg-blue-600 transition-all duration-200"
                      style={{ width: `${upload.progress}%` }}
                    />
                  </div>
                  <Show when={upload.status === "review"}>
                    <div class="mt-3 space-y-2">
                      <label class="text-xs" for={`${upload.id}-title`}>
                        标题
                      </label>
                      <input
                        id={`${upload.id}-title`}
                        class="workspace-input"
                        value={upload.metadata.title}
                        onInput={(event) =>
                          updateMetadata(upload.id, { title: event.currentTarget.value })
                        }
                      />
                      <label class="text-xs" for={`${upload.id}-summary`}>
                        摘要
                      </label>
                      <textarea
                        id={`${upload.id}-summary`}
                        class="workspace-input"
                        value={upload.metadata.summary}
                        onInput={(event) =>
                          updateMetadata(upload.id, { summary: event.currentTarget.value })
                        }
                      />
                      <label class="text-xs" for={`${upload.id}-tags`}>
                        标签
                      </label>
                      <input
                        id={`${upload.id}-tags`}
                        class="workspace-input"
                        value={upload.metadata.tags.join(", ")}
                        onInput={(event) =>
                          updateMetadata(upload.id, {
                            tags: event.currentTarget.value
                              .split(",")
                              .map((tag) => tag.trim())
                              .filter(Boolean),
                          })
                        }
                      />
                      <div class="grid grid-cols-2 gap-2">
                        <select
                          class="workspace-input"
                          aria-label="文件分类"
                          value={upload.metadata.category}
                          onChange={(event) =>
                            updateMetadata(upload.id, { category: event.currentTarget.value })
                          }
                        >
                          <option>讲义</option>
                          <option>论文</option>
                          <option>作业</option>
                          <option>自定义分类</option>
                        </select>
                        <select
                          class="workspace-input"
                          aria-label="文件路径"
                          value={upload.metadata.path}
                          onChange={(event) =>
                            updateMetadata(upload.id, { path: event.currentTarget.value })
                          }
                        >
                          <option>/SE2303/Week04</option>
                          <option>/SE2303/Papers</option>
                          <option>/Private Drafts</option>
                        </select>
                      </div>
                      <Show when={!upload.metadata.title.trim()}>
                        <p role="alert" class="text-xs text-rose-700">
                          请输入标题
                        </p>
                      </Show>
                      <Button
                        variant="solid"
                        size="sm"
                        class="workspace-action-success"
                        onClick={() => props.controller.approveUpload(upload.id)}
                      >
                        确认入库并建立索引
                      </Button>
                    </div>
                  </Show>
                </article>
              )}
            </For>
            <Show
              when={groups().length > 0}
              fallback={<p class="workspace-empty">没有匹配的文件</p>}
            >
              <For each={groups()}>
                {({ directory, files: directoryFiles }) => {
                  const searchActive = () => Boolean(normalizedSearch());
                  const expanded = () =>
                    searchActive() || expandedKnowledgeBases().has(directory.id);
                  return (
                    <section class="workspace-knowledge-base">
                      <button
                        class="workspace-knowledge-base-header"
                        type="button"
                        disabled={searchActive()}
                        aria-label={
                          searchActive()
                            ? `搜索期间展开知识库 ${directory.name}`
                            : `${expanded() ? "收起" : "展开"}知识库 ${directory.name}`
                        }
                        aria-expanded={expanded()}
                        onClick={() => toggleKnowledgeBase(directory.id)}
                      >
                        <Show when={expanded()} fallback={<ChevronRight size={16} />}>
                          <ChevronDown size={16} />
                        </Show>
                        <Folder size={16} />
                        <span class="workspace-knowledge-base-name">{directory.name}</span>
                      </button>
                      <Show when={expanded()}>
                        <div class="workspace-knowledge-base-content">
                          <Show
                            when={directoryFiles.length > 0}
                            fallback={
                              <p class="workspace-knowledge-base-empty">该知识库暂无文件</p>
                            }
                          >
                            <For each={directoryFiles}>
                              {(file) => (
                                <article
                                  class={`workspace-row ${file.status === "soft-deleted" ? "opacity-50" : ""}`}
                                >
                                  <button
                                    class="min-w-0 text-left"
                                    type="button"
                                    onClick={() => void props.controller.selectFile(file.id)}
                                  >
                                    <p class="workspace-file-name font-medium">{file.name}</p>
                                    <p class="mt-1 text-xs text-slate-500">
                                      {file.kind} · {file.statusDetail}
                                    </p>
                                  </button>
                                </article>
                              )}
                            </For>
                          </Show>
                        </div>
                      </Show>
                    </section>
                  );
                }}
              </For>
            </Show>
          </Tabs.Content>
          <Tabs.Content value="sessions" class="space-y-3">
            <div class="flex items-center justify-between gap-3">
              <div>
                <h3 class="font-medium">当前工作区会话</h3>
                <p class="text-xs text-slate-500">选择或管理已有会话</p>
              </div>
              <Show when={props.controller.canWriteWorkspace()}>
                <Menu.Root>
                  <Menu.Trigger
                    class="workspace-new-session-button"
                    aria-label="新建 Session"
                    disabled={workspace()?.sessionStatus === "loading"}
                  >
                    <Plus size={18} />
                    <span>新建 Session</span>
                  </Menu.Trigger>
                  <Menu.Positioner>
                    <Menu.Content class="workspace-session-menu">
                      <Menu.Item
                        value="blank"
                        onSelect={() => void props.controller.createSession("blank")}
                      >
                        <Plus size={16} />
                        空白对话
                      </Menu.Item>
                      <Menu.Item
                        value="quiz"
                        onSelect={() => void props.controller.createSession("quiz")}
                      >
                        <ListChecks size={16} />
                        生成测验
                      </Menu.Item>
                      <Menu.Item
                        value="cheatsheet"
                        onSelect={() => void props.controller.createSession("cheatsheet")}
                      >
                        <FileText size={16} />
                        重点速览
                      </Menu.Item>
                      <Menu.Item
                        value="crash-course"
                        onSelect={() => void props.controller.createSession("crash-course")}
                      >
                        <Zap size={16} />
                        速通计划
                      </Menu.Item>
                    </Menu.Content>
                  </Menu.Positioner>
                </Menu.Root>
              </Show>
            </div>
            <For each={workspace()?.sessions ?? []}>
              {(item) => (
                <article
                  class={`workspace-session-card ${item.id === workspace()?.activeSessionId ? "workspace-session-card-active" : ""}`}
                >
                  <button
                    class="workspace-session-card-main"
                    type="button"
                    aria-current={item.id === workspace()?.activeSessionId ? "page" : undefined}
                    disabled={workspace()?.sessionStatus === "loading"}
                    onClick={() => void props.controller.selectSession(item.id)}
                  >
                    <strong>{item.title}</strong>
                    <span>
                      {item.messages.length} 条消息 · {item.workflowId}
                    </span>
                  </button>
                  <Show when={props.controller.canWriteWorkspace()}>
                    <Menu.Root>
                      <Menu.Trigger
                        class="workspace-session-card-menu"
                        aria-label={`管理 ${item.title}`}
                      >
                        <MoreHorizontal size={16} />
                      </Menu.Trigger>
                      <Menu.Positioner>
                        <Menu.Content class="workspace-session-menu">
                          <Menu.Item
                            value="fork"
                            disabled={
                              workspace()?.sessionStatus === "loading" ||
                              item.responseStatus === "responding"
                            }
                            onSelect={() => void props.controller.forkSession(item.id)}
                          >
                            <GitFork size={16} />
                            Fork
                          </Menu.Item>
                          <Menu.Item
                            value="rename"
                            onSelect={() => props.onSessionManage("rename", item.id)}
                          >
                            重命名
                          </Menu.Item>
                          <Menu.Item
                            value="delete"
                            onSelect={() => props.onSessionManage("delete", item.id)}
                          >
                            删除
                          </Menu.Item>
                        </Menu.Content>
                      </Menu.Positioner>
                    </Menu.Root>
                  </Show>
                </article>
              )}
            </For>
            <Show when={workspace()?.sessionError}>
              {(error) => <p class="text-sm text-red-600">{error()}</p>}
            </Show>
          </Tabs.Content>
        </div>
      </Tabs.Root>
    </aside>
  );
}
