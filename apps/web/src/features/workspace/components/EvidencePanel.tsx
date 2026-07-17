import { createMemo, createSignal, For, Show } from "solid-js";
import type { WorkspaceController } from "../createWorkspaceController";
import { MarkdownView } from "./MarkdownView";

export interface EvidencePanelProps {
  controller: WorkspaceController;
  evidenceRef(key: string, element: HTMLElement | undefined): void;
  onSection(messageId: string, referenceId: string): void;
}

export function EvidencePanel(props: EvidencePanelProps) {
  const [expanded, setExpanded] = createSignal<string | null>(null);
  const groups = createMemo(() => {
    const workspace = props.controller.activeWorkspace();
    const session = props.controller.activeSession();
    if (!workspace) return [];
    const selected = workspace.files.find(
      (file) => file.id === props.controller.state.selectedFileId,
    );
    const cited = workspace.files.filter((file) =>
      session?.messages.some((message) =>
        message.references?.some((reference) => reference.fileId === file.id),
      ),
    );
    return selected ? [selected, ...cited.filter((file) => file.id !== selected.id)] : cited;
  });
  return (
    <section class="min-h-0 flex h-full flex-col">
      <header class="border-b border-slate-200 p-4">
        <p class="workspace-eyebrow">会话证据</p>
        <h2 class="mt-1 text-base font-semibold">原文</h2>
      </header>
      <div class="min-h-0 flex-1 overflow-y-auto p-3">
        <Show when={groups().length} fallback={<p class="workspace-empty">当前会话暂无引用</p>}>
          <For each={groups()}>
            {(file) => {
              const activeReference = () =>
                props.controller.state.activeReference &&
                props.controller
                  .activeSession()
                  ?.messages.find(
                    (message) => message.id === props.controller.state.activeReference?.messageId,
                  )
                  ?.references?.find(
                    (reference) =>
                      reference.id === props.controller.state.activeReference?.referenceId,
                  );
              const open = () => expanded() === file.id || activeReference()?.fileId === file.id;
              const status = () => props.controller.documentStatus(file.id);
              return (
                <section class="overflow-hidden rounded-lg border border-slate-200">
                  <button
                    class="flex w-full items-start justify-between gap-3 p-3 text-left"
                    type="button"
                    aria-expanded={open()}
                    onClick={() => {
                      setExpanded(open() ? null : file.id);
                      if (!file.document?.sections.length)
                        void props.controller.loadDocument(file.id);
                    }}
                  >
                    <span>
                      <span class="block font-semibold">{file.name}</span>
                      <span class="mt-1 block text-xs text-slate-500">
                        {file.document?.sections.length ?? 0} 个章节
                      </span>
                    </span>
                  </button>
                  <Show when={open()}>
                    <div class="border-t border-slate-200 p-3">
                      <Show when={status() === "loading"}>
                        <p class="workspace-empty">正在加载原文…</p>
                      </Show>
                      <Show when={status() === "failed"}>
                        <div class="workspace-empty">
                          <p>原文加载失败，请重试。</p>
                          <button
                            class="workspace-trigger"
                            type="button"
                            onClick={() => void props.controller.loadDocument(file.id)}
                          >
                            重试
                          </button>
                        </div>
                      </Show>
                      <Show
                        when={
                          status() !== "loading" &&
                          status() !== "failed" &&
                          file.document?.sections.length === 0
                        }
                      >
                        <p class="workspace-empty">原文中没有可显示的章节。</p>
                      </Show>
                      <For each={file.document?.sections ?? []}>
                        {(section) => {
                          const reference = () =>
                            props.controller
                              .activeSession()
                              ?.messages.flatMap((message) =>
                                (message.references ?? []).map((item) => ({
                                  ...item,
                                  messageId: message.id,
                                })),
                              )
                              .find(
                                (item) => item.fileId === file.id && item.sectionId === section.id,
                              );
                          const highlighted = () =>
                            activeReference()?.fileId === file.id &&
                            activeReference()?.sectionId === section.id;
                          const activeEvidence = () =>
                            highlighted() ? activeReference()?.evidence : undefined;
                          const evidenceKey = () => {
                            const active = props.controller.state.activeReference;
                            return active ? `${active.messageId}:${active.referenceId}` : "";
                          };
                          return (
                            <article
                              class={`workspace-source-section ${highlighted() ? "workspace-highlight" : ""}`}
                            >
                              <button
                                type="button"
                                class="workspace-source-button"
                                onClick={() => {
                                  const source = reference();
                                  if (source) props.onSection(source.messageId, source.id);
                                }}
                              >
                                <h3>{section.heading}</h3>
                                <MarkdownView
                                  markdown={section.markdown}
                                  evidence={activeEvidence()?.text}
                                  evidenceKey={evidenceKey()}
                                  evidenceRef={props.evidenceRef}
                                />
                              </button>
                            </article>
                          );
                        }}
                      </For>
                    </div>
                  </Show>
                </section>
              );
            }}
          </For>
        </Show>
      </div>
    </section>
  );
}
