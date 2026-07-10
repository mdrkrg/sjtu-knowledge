import { FileUpload, Tabs } from "@ark-ui/solid";
import { FileUp, Pencil, RotateCw, Trash2, Upload } from "lucide-solid";
import { createSignal, For, Show } from "solid-js";
import { Button } from "@/components/ui";
import type { WorkspaceController } from "../createWorkspaceController";
import type { UploadMetadataPatch } from "../model";

interface LibraryPanelProps {
  controller: WorkspaceController;
  fileSearch: string;
  sessionSearch: string;
  uploadErrors: { name: string; reason: "unsupported-type" | "duplicate" }[];
  setFileSearch(value: string): void;
  setSessionSearch(value: string): void;
  setUploadErrors(errors: { name: string; reason: "unsupported-type" | "duplicate" }[]): void;
  onManage(action: "create" | "rename" | "delete"): void;
  onSessionManage(action: "rename" | "delete", id: string): void;
  onSessionSelected(): void;
}

export function LibraryPanel(props: LibraryPanelProps) {
  const [uploadOpen, setUploadOpen] = createSignal(false);
  const workspace = () => props.controller.activeWorkspace();
  const files = () =>
    workspace()?.files.filter((file) =>
      [file.name, file.kind, ...file.tags]
        .join(" ")
        .toLowerCase()
        .includes(props.fileSearch.toLowerCase()),
    ) ?? [];
  const sessions = () =>
    workspace()?.sessions.filter((session) =>
      [session.title, session.workflowId]
        .join(" ")
        .toLowerCase()
        .includes(props.sessionSearch.toLowerCase()),
    ) ?? [];
  const updateMetadata = (id: string, patch: UploadMetadataPatch) =>
    props.controller.updateUploadMetadata(id, patch);

  return (
    <aside class="workspace-card min-h-0 flex flex-col">
      <header class="border-b border-slate-200 p-4">
        <p class="workspace-eyebrow">知识工作区</p>
        <div class="mt-1 flex items-center justify-between gap-3">
          <h1 class="text-base font-semibold">资料库</h1>
          <span class="workspace-status">已连接</span>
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
            props.setSessionSearch("");
          }}
        >
          <For each={props.controller.state.workspaces}>
            {(item) => <option value={item.id}>{item.name}</option>}
          </For>
        </select>
        <div class="mt-3 flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            loading={workspace()?.syncStatus === "syncing"}
            onClick={() => props.controller.syncWorkspace()}
          >
            同步
          </Button>
          <Button variant="outline" size="sm" onClick={() => props.onManage("create")}>
            新建工作区
          </Button>
          <Button variant="outline" size="sm" onClick={() => props.onManage("rename")}>
            重命名
          </Button>
          <Button
            variant="outline"
            size="sm"
            aria-description={
              props.controller.state.workspaces.length === 1 ? "至少保留一个工作区" : undefined
            }
            disabled={props.controller.state.workspaces.length === 1}
            onClick={() => props.onManage("delete")}
          >
            删除
          </Button>
        </div>
        <p class="mt-2 text-xs text-slate-500">{workspace()?.lastSyncedLabel}</p>
        <Show when={props.controller.state.workspaces.length === 1}>
          <p class="mt-1 text-xs text-slate-500">至少保留一个工作区</p>
        </Show>
      </header>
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
            <div class="flex gap-2">
              <input
                id="file-search"
                class="workspace-input workspace-file-search"
                aria-label="搜索文件"
                value={props.fileSearch}
                placeholder="搜索标题、标签、类型"
                onInput={(event) => props.setFileSearch(event.currentTarget.value)}
              />
              <Button
                variant="solid"
                class="workspace-action-primary workspace-upload-button"
                aria-expanded={uploadOpen()}
                onClick={() => setUploadOpen(!uploadOpen())}
              >
                <FileUp size={16} />
                上传
              </Button>
            </div>
            <Show when={uploadOpen()}>
              <section class="workspace-upload-panel space-y-3" aria-label="上传文件">
                <FileUpload.Root
                  maxFiles={20}
                  accept={{
                    "application/pdf": [".pdf"],
                    "application/vnd.ms-powerpoint": [".ppt"],
                    "application/vnd.openxmlformats-officedocument.presentationml.presentation": [
                      ".pptx",
                    ],
                    "application/msword": [".doc"],
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [
                      ".docx",
                    ],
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
            <Show when={files().length} fallback={<p class="workspace-empty">没有匹配的文件</p>}>
              <For each={files()}>
                {(file) => (
                  <article
                    class={`workspace-row ${file.status === "soft-deleted" ? "opacity-50" : ""}`}
                  >
                    <div class="min-w-0">
                      <p class="truncate font-medium">{file.name}</p>
                      <p class="mt-1 text-xs text-slate-500">
                        {file.kind} · {file.statusDetail}
                      </p>
                    </div>
                    <Show
                      when={file.status === "ready"}
                      fallback={
                        <Show when={file.status === "failed"}>
                          <Button
                            variant="subtle"
                            size="sm"
                            class="workspace-action-warning"
                            onClick={() => props.controller.retryFile(file.id)}
                          >
                            <RotateCw size={14} />
                            重试
                          </Button>
                        </Show>
                      }
                    >
                      <Button
                        variant="subtle"
                        size="sm"
                        class={`workspace-reference-toggle ${workspace()?.referencedFileIds.includes(file.id) ? "workspace-reference-toggle-active" : ""}`}
                        aria-pressed={workspace()?.referencedFileIds.includes(file.id)}
                        onClick={() => props.controller.toggleFileReference(file.id)}
                      >
                        {workspace()?.referencedFileIds.includes(file.id) ? "已引用" : "加入引用"}
                      </Button>
                    </Show>
                  </article>
                )}
              </For>
            </Show>
          </Tabs.Content>
          <Tabs.Content value="sessions" class="space-y-3">
            <label class="block text-xs font-medium" for="session-search">
              搜索会话
            </label>
            <input
              id="session-search"
              class="workspace-input"
              value={props.sessionSearch}
              placeholder="搜索会话、工作流"
              onInput={(event) => props.setSessionSearch(event.currentTarget.value)}
            />
            <Show when={sessions().length} fallback={<p class="workspace-empty">没有匹配的会话</p>}>
              <For each={sessions()}>
                {(session) => (
                  <article class="workspace-row">
                    <button
                      class="workspace-session-select min-w-0 flex-1 text-left"
                      type="button"
                      aria-current={
                        workspace()?.activeSessionId === session.id ? "page" : undefined
                      }
                      onClick={() => {
                        props.controller.selectSession(session.id);
                        props.onSessionSelected();
                      }}
                    >
                      <p class="truncate font-medium">{session.title}</p>
                      <p class="mt-1 text-xs text-slate-500">{session.workflowId}</p>
                    </button>
                    <Button
                      variant="subtle"
                      size="sm"
                      class="workspace-session-rename"
                      aria-label={`重命名 ${session.title}`}
                      onClick={() => props.onSessionManage("rename", session.id)}
                    >
                      <Pencil size={14} />
                    </Button>
                    <Button
                      variant="subtle"
                      size="sm"
                      class="workspace-session-delete"
                      aria-label={`删除 ${session.title}`}
                      onClick={() => props.onSessionManage("delete", session.id)}
                    >
                      <Trash2 size={14} />
                    </Button>
                  </article>
                )}
              </For>
            </Show>
          </Tabs.Content>
        </div>
      </Tabs.Root>
    </aside>
  );
}
