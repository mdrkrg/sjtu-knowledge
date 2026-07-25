import { ChevronLeft, ChevronRight } from "lucide-solid";
import { createMemo, createSignal, For, Show } from "solid-js";
import { locateCitationSpans } from "../citationPoints";
import type { CitationPoint } from "../model";
import type { WorkspaceController } from "../workspaceControllerTypes";
import { type EvidenceLocationStatus, MarkdownView } from "./MarkdownView";

export interface EvidencePanelProps {
  controller: WorkspaceController;
  evidenceRef(key: string, element: HTMLElement | undefined): void;
  onSection(messageId: string, citation: CitationPoint): void;
}

export function EvidencePanel(props: EvidencePanelProps) {
  const [evidenceStatus, setEvidenceStatus] = createSignal<EvidenceLocationStatus>("idle");
  const selectedFile = createMemo(() =>
    props.controller
      .activeWorkspace()
      ?.files.find((file) => file.id === props.controller.state.previewFileId),
  );
  const activeCitation = () => props.controller.state.activeReference?.citation;
  const workspaceFiles = () => props.controller.activeWorkspace()?.files ?? [];
  const locations = createMemo(() => {
    const citation = activeCitation();
    return citation
      ? locateCitationSpans(citation, workspaceFiles())
      : { valid: [], invalid: [], unavailable: [] };
  });
  const navigableSpanIndexes = createMemo(() => {
    const citation = activeCitation();
    if (!citation) return [];
    const valid = new Set(locations().valid);
    return citation.spans.flatMap((span, index) => (valid.has(span) ? [index] : []));
  });
  const navigationPosition = createMemo(() => {
    const activeIndex = props.controller.state.activeReference?.spanIndex ?? 0;
    const index = navigableSpanIndexes().indexOf(activeIndex);
    return index < 0 ? 0 : index;
  });
  const navigate = (offset: number) => {
    const indexes = navigableSpanIndexes();
    if (!indexes.length) return;
    const position = (navigationPosition() + offset + indexes.length) % indexes.length;
    const index = indexes[position];
    if (index !== undefined) void props.controller.selectReferenceSpan(index);
  };
  const legacyLocationStatus = createMemo(() => {
    const citation = activeCitation();
    const location = citation?.legacyLocation;
    if (!location) return undefined;
    const file = workspaceFiles().find(
      (candidate) =>
        candidate.backendDocumentId === location.documentId || candidate.id === location.documentId,
    );
    if (!file?.document) return "unavailable" as const;
    const section = file.document.sections.find((candidate) => candidate.id === location.sectionId);
    const range = location.rendered;
    return section && section.markdown.slice(range.start, range.end) === range.text
      ? ("valid" as const)
      : ("invalid" as const);
  });
  return (
    <section class="min-h-0 flex h-full flex-col">
      <header class="border-b border-slate-200 p-4">
        <p class="workspace-eyebrow">会话证据</p>
        <h2 class="mt-1 text-base font-semibold">原文</h2>
      </header>
      <Show when={activeCitation()}>
        {(citation) => (
          <aside class="border-b border-slate-200 bg-amber-50 p-3">
            <p class="workspace-eyebrow">Evidence Snapshot</p>
            <p class="mt-1 whitespace-pre-wrap text-sm text-slate-700">
              {citation().snapshot.text}
            </p>
            <Show when={navigableSpanIndexes().length > 1}>
              <nav class="mt-3 flex items-center gap-2" aria-label="引用原文范围">
                <button
                  type="button"
                  class="workspace-icon-button"
                  aria-label="上一个引用范围"
                  title="上一个引用范围"
                  onClick={() => navigate(-1)}
                >
                  <ChevronLeft size={16} aria-hidden="true" />
                </button>
                <span class="text-xs text-slate-600" aria-live="polite">
                  范围 {navigationPosition() + 1} / {navigableSpanIndexes().length}
                </span>
                <button
                  type="button"
                  class="workspace-icon-button"
                  aria-label="下一个引用范围"
                  title="下一个引用范围"
                  onClick={() => navigate(1)}
                >
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              </nav>
            </Show>
            <Show when={citation().spans.length === 0 && !citation().legacyLocation}>
              <p class="workspace-evidence-unlocatable">仅有检索快照，无法定位到当前原文。</p>
            </Show>
            <Show when={locations().invalid.length > 0 && locations().valid.length === 0}>
              <p class="workspace-evidence-unlocatable">原文版本已变化，已停止定位。</p>
            </Show>
            <Show when={locations().invalid.length > 0 && locations().valid.length > 0}>
              <p class="workspace-evidence-unlocatable">部分原文定位已失效，其余范围仍可高亮。</p>
            </Show>
            <Show when={locations().unavailable.length > 0}>
              <p class="workspace-evidence-unlocatable">部分引用文档不可用或尚未加载。</p>
            </Show>
            <Show when={legacyLocationStatus() === "invalid"}>
              <p class="workspace-evidence-unlocatable">历史引用版本无法验证。</p>
            </Show>
            <Show when={legacyLocationStatus() === "unavailable"}>
              <p class="workspace-evidence-unlocatable">历史引用原文不可用。</p>
            </Show>
          </aside>
        )}
      </Show>
      <div class="min-h-0 flex-1 overflow-y-auto p-3">
        <Show
          when={selectedFile()}
          fallback={
            activeCitation() ? (
              <p class="workspace-empty">引用原文不可用；已保留上方 Evidence Snapshot。</p>
            ) : (
              <p class="workspace-empty">请选择文件或引用以预览原文。</p>
            )
          }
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
                      const citation = () =>
                        props.controller
                          .activeSession()
                          ?.messages.flatMap((message) =>
                            message.content.flatMap((part) =>
                              part.type === "claim"
                                ? part.citations.map((item) => ({ ...item, messageId: message.id }))
                                : [],
                            ),
                          )
                          .find(
                            (item) => item.fileId === file().id && item.sectionId === section.id,
                          );
                      const sectionRanges = () => {
                        const citation = activeCitation();
                        if (!citation) return [];
                        const valid = locations()
                          .valid.filter(
                            (span) =>
                              (file().backendDocumentId === span.documentId ||
                                file().id === span.documentId) &&
                              span.sectionId === section.id,
                          )
                          .map((span) => span.rendered);
                        if (
                          citation.legacyLocation &&
                          legacyLocationStatus() === "valid" &&
                          (file().backendDocumentId === citation.legacyLocation.documentId ||
                            file().id === citation.legacyLocation.documentId) &&
                          citation.legacyLocation.sectionId === section.id
                        )
                          valid.push(citation.legacyLocation.rendered);
                        return valid;
                      };
                      const highlighted = () => sectionRanges().length > 0;
                      const activeEvidence = () => sectionRanges();
                      const evidenceKey = () => {
                        const active = props.controller.state.activeReference;
                        return highlighted() && active
                          ? `${active.messageId}:${active.citation.key}`
                          : undefined;
                      };
                      return (
                        <article
                          class={`workspace-source-section ${highlighted() ? "workspace-highlight" : ""}`}
                        >
                          <button
                            type="button"
                            class="workspace-source-button"
                            onClick={() => {
                              const source = citation();
                              if (source) props.onSection(source.messageId, source);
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
