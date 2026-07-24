import { Menu, Tabs } from "@ark-ui/solid";
import {
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleX,
  Clock,
  FileText,
  FileUp,
  Folder,
  GitFork,
  ListChecks,
  LoaderCircle,
  MoreHorizontal,
  Plus,
  Trash2,
  TriangleAlert,
  Zap,
} from "lucide-solid";
import { createSignal, For, Show } from "solid-js";
import type { WorkspaceController } from "../createWorkspaceController";
import type { FileAsset, UploadItem, Workspace } from "../model";

interface Props {
  controller: WorkspaceController;
  fileSearch: string;
  setFileSearch(value: string): void;
  onSessionManage(action: "rename" | "delete", id: string): void;
  onKnowledgeBaseManage(action: "create" | "edit" | "delete", id?: string): void;
  onFileDelete(file: FileAsset): void;
}

const roleLabel = (role: string) =>
  role === "owner" ? "所有者" : role === "editor" ? "读写" : role === "viewer" ? "只读" : role;
const formatBytes = (value: number) => {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let index = 0;
  let size = value;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${units[index]}`;
};

type UploadStage = {
  key: "uploading" | "waiting" | "processing" | "complete" | "failed" | "cancelled" | "paused";
  title: string;
  detail?: string;
  Icon: typeof FileText;
};

const stageTitle = (currentStage: string | null, fallback: string): string =>
  currentStage
    ? ({
        docreader: "文件读取",
        chunking: "文本切分",
        embedding: "向量化",
        multimodal: "多模态处理",
        postprocess: "后处理",
      }[currentStage] ?? currentStage)
    : fallback;

const parseStage = (
  parseStatus: FileAsset["parseStatus"] | null,
  enableStatus: string | null,
  currentStage: string | null,
): UploadStage => {
  switch (parseStatus) {
    case "pending":
      return { key: "waiting", title: stageTitle(currentStage, "排队等待解析"), Icon: Clock };
    case "processing":
      return { key: "processing", title: stageTitle(currentStage, "正在解析"), Icon: LoaderCircle };
    case "finalizing":
      return { key: "processing", title: stageTitle(currentStage, "解析收尾"), Icon: LoaderCircle };
    case "completed":
      return {
        key: "complete",
        title: stageTitle(currentStage, "解析完成"),
        detail: enableStatus === "enabled" ? "已启用" : "未启用",
        Icon: CircleCheck,
      };
    case "failed":
      return { key: "failed", title: stageTitle(currentStage, "解析失败"), Icon: CircleX };
    case "cancelled":
      return { key: "cancelled", title: stageTitle(currentStage, "已取消"), Icon: CircleX };
    default:
      return { key: "waiting", title: stageTitle(currentStage, "已上传，等待解析"), Icon: Clock };
  }
};

const uploadStage = (upload: UploadItem): UploadStage => {
  if (upload.uploadState === "failed") return { key: "failed", title: "上传失败", Icon: CircleX };
  if (upload.uploadState === "uploading")
    return {
      key: "uploading",
      title: "正在上传",
      detail: "文件已提交，等待服务器响应",
      Icon: FileUp,
    };
  if (
    upload.pollState === "paused" &&
    !["completed", "failed", "cancelled"].includes(upload.parseStatus ?? "")
  )
    return {
      key: "paused",
      title: "解析进行中，状态检查已暂停",
      detail: "可重新检查最新状态",
      Icon: TriangleAlert,
    };
  return parseStage(upload.parseStatus, upload.enableStatus, upload.currentStage);
};

function Metadata(props: { workspace: Workspace }) {
  const workspace = () => props.workspace;
  return (
    <div class="workspace-metadata">
      <span class="workspace-status">{roleLabel(workspace().role)}</span>
      <Show when={workspace().description}>
        <p>{workspace().description}</p>
      </Show>
      <Show when={workspace().business}>
        <p>{workspace().business}</p>
      </Show>
      <p>
        {formatBytes(workspace().storageUsed)} / {formatBytes(workspace().storageQuota)}
      </p>
      <p>更新于 {new Date(workspace().updatedAt).toLocaleString()}</p>
    </div>
  );
}

export function LibraryPanel(props: Props) {
  const [expandedKnowledgeBases, setExpandedKnowledgeBases] = createSignal<ReadonlySet<string>>(
    new Set(),
  );
  const workspace = () => props.controller.activeWorkspace();
  const normalizedSearch = () => props.fileSearch.trim().toLowerCase();
  const groups = () => {
    const query = normalizedSearch();
    const workspaceValue = workspace();
    return (workspaceValue?.knowledgeBases ?? [])
      .slice()
      .sort((left, right) => Number(Boolean(right.is_pinned)) - Number(Boolean(left.is_pinned)))
      .map((knowledgeBase) => ({
        knowledgeBase,
        files: (workspaceValue?.files ?? [])
          .map((file, index) => ({ file, index }))
          .filter(
            ({ file }) =>
              file.knowledgeBaseId === knowledgeBase.id &&
              (!query ||
                [file.name, file.kind, ...file.tags].join(" ").toLowerCase().includes(query)),
          )
          .sort((left, right) => {
            const createdAt = Date.parse(right.file.createdAt) - Date.parse(left.file.createdAt);
            return Number.isNaN(createdAt) || createdAt === 0
              ? left.index - right.index
              : createdAt;
          })
          .map(({ file }) => file),
        uploads: (workspaceValue?.uploads ?? [])
          .map((upload, index) => ({ upload, index }))
          .filter(
            ({ upload }) =>
              upload.knowledgeBaseId === knowledgeBase.id &&
              (!query || [upload.name, upload.mimeType].join(" ").toLowerCase().includes(query)),
          )
          .sort((left, right) => {
            const createdAt =
              Date.parse(right.upload.createdAt) - Date.parse(left.upload.createdAt);
            return Number.isNaN(createdAt) || createdAt === 0
              ? left.index - right.index
              : createdAt;
          })
          .map(({ upload }) => upload),
      }));
  };
  const visibleFiles = () => groups().flatMap((group) => group.files);
  const allVisibleFilesSelected = () =>
    visibleFiles().length > 0 && visibleFiles().every((file) => file.retrievalSelected);
  const toggleKnowledgeBase = (id: string) =>
    setExpandedKnowledgeBases((expanded) => {
      const next = new Set(expanded);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const expanded = (id: string) => Boolean(normalizedSearch()) || expandedKnowledgeBases().has(id);

  const fileRow = (file: FileAsset) => {
    const stage = parseStage(file.parseStatus, file.enableStatus, file.currentStage);
    const StageIcon = stage.Icon;
    const previewed = () => props.controller.state.previewFileId === file.id;
    return (
      <article
        class={`workspace-row workspace-file-row workspace-upload-${stage.key}`}
        aria-live="polite"
      >
        <label class="workspace-file-retrieval-toggle">
          <input
            type="checkbox"
            aria-label={`检索 ${file.name}`}
            checked={file.retrievalSelected}
            onChange={() => props.controller.toggleFileRetrieval(file.id)}
          />
          <span class="sr-only">
            {file.retrievalSelected ? "已选择用于检索" : "未选择用于检索"}
          </span>
        </label>
        <button
          class={`workspace-file-row-main${previewed() ? " workspace-file-row-main-previewed" : ""}`}
          type="button"
          aria-label={`预览 ${file.name}`}
          onClick={() => void props.controller.selectFile(file.id)}
        >
          <span
            class="workspace-upload-status-icon"
            role="img"
            aria-label={stage.title}
            title={stage.title}
          >
            <StageIcon
              class={stage.key === "processing" ? "workspace-upload-status-icon-active" : ""}
              size={16}
            />
          </span>
          <span class="workspace-file-lines min-w-0 flex-1">
            <span class="workspace-file-name font-medium">{file.name}</span>
            <span class="workspace-file-meta">
              <span class="workspace-file-kind">{file.kind}</span>
              <span class="workspace-upload-status">{stage.title}</span>
              <Show when={file.currentAttempt !== null}>
                <span class="workspace-upload-detail">第 {file.currentAttempt} 次</span>
              </Show>
              <Show when={stage.detail}>
                <span class="workspace-upload-detail">{stage.detail}</span>
              </Show>
              <Show when={file.retrievalSelected && file.status !== "ready"}>
                <span class="workspace-file-unavailable">当前不可检索</span>
              </Show>
              <Show when={file.errorMessage}>
                <span class="workspace-upload-error">{file.errorMessage}</span>
              </Show>
            </span>
          </span>
        </button>
        <Show when={props.controller.canWriteWorkspace()}>
          <button
            class="workspace-file-delete-action"
            type="button"
            aria-label={`删除 ${file.name}`}
            title="删除文件"
            onClick={() => props.onFileDelete(file)}
          >
            <Trash2 size={12} stroke-width={2} />
          </button>
        </Show>
      </article>
    );
  };

  const uploadRow = (upload: UploadItem) => {
    const stage = uploadStage(upload);
    const StageIcon = stage.Icon;
    return (
      <article
        class={`workspace-row workspace-upload-row workspace-upload-${stage.key}`}
        aria-live="polite"
      >
        <span
          class="workspace-upload-status-icon"
          role="img"
          aria-label={stage.title}
          title={stage.title}
        >
          <StageIcon
            class={
              stage.key === "uploading" || stage.key === "processing"
                ? "workspace-upload-status-icon-active"
                : ""
            }
            size={16}
          />
        </span>
        <div class="workspace-file-lines min-w-0 flex-1">
          <span class="workspace-file-name font-medium">{upload.name}</span>
          <span class="workspace-file-meta">
            <span class="workspace-file-kind">{upload.mimeType || "文件"}</span>
            <span class="workspace-upload-status">{stage.title}</span>
            <Show when={upload.currentAttempt !== null}>
              <span class="workspace-upload-detail">第 {upload.currentAttempt} 次</span>
            </Show>
            <Show when={stage.detail}>
              <span class="workspace-upload-detail">{stage.detail}</span>
            </Show>
            <Show when={upload.errorMessage}>
              <span class="workspace-upload-error">{upload.errorMessage}</span>
            </Show>
            <Show when={upload.statusCheckError}>
              <span class="workspace-upload-error">状态检查失败：{upload.statusCheckError}</span>
            </Show>
          </span>
        </div>
        <Show when={upload.pollState === "paused" && upload.knowledgeId}>
          <button
            class="workspace-upload-action"
            type="button"
            onClick={() => void props.controller.retryUploadStatus(upload.localId)}
          >
            重新检查
          </button>
        </Show>
        <button
          class="workspace-upload-action"
          type="button"
          aria-label={`移除 ${upload.name}`}
          onClick={() => props.controller.removeUpload(upload.localId)}
        >
          <Trash2 size={14} />
        </button>
      </article>
    );
  };
  return (
    <aside class="workspace-card min-h-0 flex flex-col">
      <header class="workspace-library-header">
        <div class="workspace-panel-title">
          <h2>左侧工作区</h2>
        </div>
        <label class="mt-3 block text-xs font-medium" for="workspace-select">
          工作区
        </label>
        <select
          id="workspace-select"
          class="workspace-input mt-1"
          value={props.controller.state.activeWorkspaceId ?? ""}
          disabled={
            props.controller.state.workspaceStatus === "loading" ||
            props.controller.state.workspaceStatus === "switching"
          }
          onChange={async (event) => {
            await props.controller.selectWorkspace(event.currentTarget.value);
            props.setFileSearch("");
          }}
        >
          <For each={props.controller.state.workspaces}>
            {(item) => <option value={item.id}>{item.name}</option>}
          </For>
        </select>
        <Show when={workspace()}>{(item) => <Metadata workspace={item()} />}</Show>
        <Show when={props.controller.state.workspaceError}>
          {(error) => (
            <p role="alert" class="mt-2 text-xs text-red-600">
              {error()}
            </p>
          )}
        </Show>
        <Show
          when={
            !props.controller.state.workspaces.length &&
            props.controller.state.workspaceStatus === "idle"
          }
        >
          <p class="mt-2 text-xs text-slate-500">
            当前账号没有可用工作区
            {props.controller.state.tenantRequired ? "，请先在 WeKnora 中创建或加入工作区" : ""}
          </p>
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
            <div class="workspace-file-toolbar">
              <input
                class="workspace-input workspace-file-search"
                aria-label="搜索文件"
                value={props.fileSearch}
                onInput={(event) => props.setFileSearch(event.currentTarget.value)}
                placeholder="搜索标题、标签、类型"
              />
              <button
                class="workspace-new-session-button workspace-file-selection-button"
                type="button"
                disabled={visibleFiles().length === 0}
                aria-label={allVisibleFilesSelected() ? "取消全选文件" : "全选文件"}
                onClick={() => {
                  const files = visibleFiles();
                  props.controller.setFileRetrievalSelection(
                    files.map((file) => file.id),
                    !files.every((file) => file.retrievalSelected),
                  );
                }}
              >
                {allVisibleFilesSelected() ? "取消全选文件" : "全选文件"}
              </button>
            </div>
            <Show when={props.controller.canWriteWorkspace()}>
              <button
                class="workspace-new-session-button"
                type="button"
                disabled={workspace()?.knowledgeBaseMutationStatus === "saving"}
                onClick={() => props.onKnowledgeBaseManage("create")}
              >
                <Plus size={16} /> 新建知识库
              </button>
            </Show>
            <Show when={workspace()?.fileStatus === "loading"}>
              <p class="workspace-empty">正在加载文件</p>
            </Show>
            <Show when={workspace()?.fileError}>
              {(error) => (
                <p role="alert" class="workspace-empty text-red-600">
                  {error()}
                </p>
              )}
            </Show>
            <Show when={workspace()?.fileStatus === "idle"}>
              <Show when={groups().length} fallback={<p class="workspace-empty">没有匹配的文件</p>}>
                <For each={groups()}>
                  {(group) => (
                    <section class="workspace-knowledge-base">
                      <div class="workspace-knowledge-base-title">
                        <button
                          class="workspace-knowledge-base-header"
                          type="button"
                          disabled={Boolean(normalizedSearch())}
                          aria-expanded={expanded(group.knowledgeBase.id)}
                          onClick={() => toggleKnowledgeBase(group.knowledgeBase.id)}
                        >
                          <Show
                            when={expanded(group.knowledgeBase.id)}
                            fallback={<ChevronRight size={16} />}
                          >
                            <ChevronDown size={16} />
                          </Show>
                          <Folder size={16} />
                          <span class="workspace-knowledge-base-name">
                            {group.knowledgeBase.name}
                          </span>
                          <Show when={group.knowledgeBase.is_pinned}>
                            <span class="workspace-kb-pin">置顶</span>
                          </Show>
                        </button>
                        <Show when={props.controller.canWriteWorkspace()}>
                          <Menu.Root>
                            <Menu.Trigger
                              class="workspace-session-card-menu"
                              aria-label="管理知识库"
                            >
                              <MoreHorizontal size={16} />
                            </Menu.Trigger>
                            <Menu.Positioner>
                              <Menu.Content class="workspace-session-menu">
                                <Menu.Item
                                  value="edit"
                                  onSelect={() =>
                                    props.onKnowledgeBaseManage("edit", group.knowledgeBase.id)
                                  }
                                >
                                  编辑
                                </Menu.Item>
                                <Menu.Item
                                  value="pin"
                                  onSelect={() =>
                                    void props.controller.toggleKnowledgeBasePin(
                                      group.knowledgeBase.id,
                                    )
                                  }
                                >
                                  {group.knowledgeBase.is_pinned ? "取消置顶" : "置顶"}
                                </Menu.Item>
                                <Show when={props.controller.canManageWorkspace()}>
                                  <Menu.Item
                                    value="delete"
                                    onSelect={() =>
                                      props.onKnowledgeBaseManage("delete", group.knowledgeBase.id)
                                    }
                                  >
                                    删除
                                  </Menu.Item>
                                </Show>
                              </Menu.Content>
                            </Menu.Positioner>
                          </Menu.Root>
                        </Show>
                        <Show when={props.controller.canWriteWorkspace()}>
                          <label class="workspace-kb-upload">
                            <span class="sr-only">上传到 {group.knowledgeBase.name}</span>
                            <FileUp size={16} />
                            <input
                              type="file"
                              multiple
                              aria-label={`上传到 ${group.knowledgeBase.name}`}
                              onChange={(event) => {
                                const files = Array.from(event.currentTarget.files ?? []);
                                if (!files.length) return;
                                setExpandedKnowledgeBases(
                                  (expanded) => new Set([...expanded, group.knowledgeBase.id]),
                                );
                                void props.controller.uploadFiles(group.knowledgeBase.id, files);
                                event.currentTarget.value = "";
                              }}
                            />
                          </label>
                        </Show>
                      </div>
                      <Show when={expanded(group.knowledgeBase.id)}>
                        <div class="workspace-knowledge-base-content">
                          <Show
                            when={group.files.length || group.uploads.length}
                            fallback={
                              <p class="workspace-knowledge-base-empty">该知识库暂无文件</p>
                            }
                          >
                            <For each={group.files}>{fileRow}</For>
                            <For each={group.uploads}>{uploadRow}</For>
                          </Show>
                        </div>
                      </Show>
                    </section>
                  )}
                </For>
              </Show>
            </Show>
          </Tabs.Content>
          <Tabs.Content value="sessions" class="space-y-3">
            <div class="flex items-center justify-between gap-3">
              <div>
                <h3 class="font-medium">当前工作区会话</h3>
                <p class="text-xs text-slate-500">选择或管理已有会话</p>
              </div>
              <Show when={props.controller.canUseSessions()}>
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
            <Show when={workspace()?.sessionStatus === "loading"}>
              <p class="workspace-empty">正在加载会话</p>
            </Show>
            <Show when={workspace()?.sessionError}>
              {(error) => (
                <p role="alert" class="text-sm text-red-600">
                  {error()}
                </p>
              )}
            </Show>
            <Show when={workspace()?.sessionStatus === "idle" && !workspace()?.sessions.length}>
              <p class="workspace-empty">当前工作区暂无会话</p>
            </Show>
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
                      {item.messageCount} 条消息 · {item.workflowId}
                    </span>
                  </button>
                  <Show when={props.controller.canUseSessions()}>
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
                              Boolean(item.activeTurn) ||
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
          </Tabs.Content>
        </div>
      </Tabs.Root>
    </aside>
  );
}
