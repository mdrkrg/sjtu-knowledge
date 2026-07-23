import { createMemo, createSignal, For, Show } from "solid-js";
import type { WorkspaceController } from "../createWorkspaceController";
import { type EvidenceLocationStatus, MarkdownView } from "./MarkdownView";

export interface EvidencePanelProps {
  controller: WorkspaceController;
  evidenceRef(key: string, element: HTMLElement | undefined): void;
  onSection(messageId: string, referenceId: string): void;
}

export function EvidencePanel(props: EvidencePanelProps) {
  const [evidenceStatus, setEvidenceStatus] = createSignal<EvidenceLocationStatus>("idle");
  const selectedFile = createMemo(() =>
    props.controller
      .activeWorkspace()
      ?.files.find((file) => file.id === props.controller.state.selectedFileId),
  );
  const activeReference = () =>
    props.controller.state.activeReference &&
    props.controller
      .activeSession()
      ?.messages.find((message) => message.id === props.controller.state.activeReference?.messageId)
      ?.references?.find(
        (reference) => reference.id === props.controller.state.activeReference?.referenceId,
      );
  return (
    <section class="min-h-0 flex h-full flex-col">
      <header class="border-b border-slate-200 p-4">
        <p class="workspace-eyebrow">会话证据</p>
        <h2 class="mt-1 text-base font-semibold">原文</h2>
      </header>
      <div class="min-h-0 flex-1 overflow-y-auto p-3">
        <Show
          when={selectedFile()}
          fallback={<p class="workspace-empty">请选择文件或引用以预览原文。</p>}
        >
          {(file) => {
            const status = () => props.controller.documentStatus(file().id);
            return (
              <section class="overflow-hidden rounded-lg border border-slate-200">
                <header class="p-3">
                  <span class="block font-semibold">{file().name}</span>
                  <span class="mt-1 block text-xs text-slate-500">
                    {file().document?.sections.length ?? 0} 个章节
                  </span>
                </header>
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
                        onClick={() => void props.controller.loadDocument(file().id)}
                      >
                        重试
                      </button>
                    </div>
                  </Show>
                  <Show
                    when={
                      status() !== "loading" &&
                      status() !== "failed" &&
                      file().document?.sections.length === 0
                    }
                  >
                    <p class="workspace-empty">原文中没有可显示的章节。</p>
                  </Show>
                  <For each={file().document?.sections ?? []}>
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
                            (item) => item.fileId === file().id && item.sectionId === section.id,
                          );
                      const highlighted = () =>
                        activeReference()?.fileId === file().id &&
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
                              evidence={activeEvidence()}
                              evidenceKey={evidenceKey()}
                              evidenceRef={props.evidenceRef}
                              onEvidenceStatus={(key, status) => {
                                if (key === evidenceKey()) setEvidenceStatus(status);
                              }}
                            />
                            <Show when={highlighted() && evidenceStatus() === "source-mismatch"}>
                              <p class="workspace-evidence-unlocatable">
                                原文已变更，无法定位精确引用
                              </p>
                            </Show>
                            <Show when={highlighted() && evidenceStatus() === "rendering-failed"}>
                              <p class="workspace-evidence-unlocatable">
                                当前格式暂无法精确定位引用
                              </p>
                            </Show>
                          </button>
                        </article>
                      );
                    }}
                  </For>
                </div>
              </section>
            );
          }}
        </Show>
      </div>
    </section>
  );
}
