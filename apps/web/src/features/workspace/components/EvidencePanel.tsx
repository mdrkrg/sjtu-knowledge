import { ChevronLeft, ChevronRight, Copy, Download } from "lucide-solid";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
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
  const [fallbackExpanded, setFallbackExpanded] = createSignal(false);
  const [fallbackOverflowing, setFallbackOverflowing] = createSignal(false);
  const [downloadNotice, setDownloadNotice] = createSignal("");
  let fallbackContent: HTMLParagraphElement | undefined;
  let downloadLinkInput: HTMLInputElement | undefined;
  const selectedFile = createMemo(() =>
    props.controller
      .activeWorkspace()
      ?.files.find((file) => file.id === props.controller.state.previewFileId),
  );
  const downloadUrl = (file: { id: string }) =>
    `/api/documents/${encodeURIComponent(file.id)}/download?workspace_id=${encodeURIComponent(
      props.controller.state.activeWorkspaceId ?? "",
    )}`;
  const copyDownloadLink = async (file: { id: string }) => {
    const url = new URL(downloadUrl(file), window.location.href).href;
    if (downloadLinkInput) downloadLinkInput.value = url;
    setDownloadNotice("");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard API unavailable");
      await navigator.clipboard.writeText(url);
      setDownloadNotice("下载链接已复制。");
    } catch {
      downloadLinkInput?.focus();
      downloadLinkInput?.select();
      setDownloadNotice("无法自动复制，下载链接已选中，请使用系统复制命令。");
    }
  };
  const activeCitation = () => props.controller.state.activeReference?.citation;
  const activeReferenceKey = () => {
    const active = props.controller.state.activeReference;
    return active ? `${active.messageId}:${active.citation.key}` : "";
  };
  const workspaceFiles = () => props.controller.activeWorkspace()?.files ?? [];
  const locations = createMemo(() => {
    const citation = activeCitation();
    return citation
      ? locateCitationSpans(citation, workspaceFiles())
      : { valid: [], invalid: [], unavailable: [], resolved: [], schemaMismatch: [] };
  });
  const activeResolved = createMemo(() => {
    const spanIndex = props.controller.state.activeReference?.spanIndex ?? 0;
    const span = activeCitation()?.spans[spanIndex];
    return (
      locations().resolved.find((location) => location.span === span) ?? locations().resolved[0]
    );
  });
  const documentView = () => props.controller.state.activeReference?.documentView ?? "current";
  const showingHistorical = createMemo(
    () => documentView() === "historical" && activeResolved()?.target === "historical",
  );
  const displayDocument = createMemo(() =>
    showingHistorical() ? activeResolved()?.document : selectedFile()?.document,
  );
  const currentRevisionVerified = createMemo(
    () => activeResolved()?.target === "current" && activeResolved()?.revisionDrift === true,
  );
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
    const location = activeCitation()?.legacyLocation;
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
  const citationFiles = createMemo(() => {
    const citation = activeCitation();
    if (!citation) return [];
    const documentIds = new Set([
      ...citation.spans.map((span) => span.documentId),
      ...(citation.legacyLocation ? [citation.legacyLocation.documentId] : []),
    ]);
    return workspaceFiles().filter(
      (file) =>
        documentIds.has(file.id) ||
        (file.backendDocumentId !== undefined && documentIds.has(file.backendDocumentId)),
    );
  });
  const citationLoading = createMemo(() =>
    citationFiles().some((file) => {
      const status = props.controller.documentStatus(file.id);
      return !file.document && (status === "idle" || status === "loading");
    }),
  );
  const failedCitationFiles = createMemo(() =>
    citationFiles().filter((file) => props.controller.documentStatus(file.id) === "failed"),
  );
  const fallbackReason = createMemo(() => {
    const citation = activeCitation();
    if (!citation || citationLoading()) return undefined;
    if (evidenceStatus() === "rendering-failed") return "当前内容格式暂无法安全高亮";
    if (evidenceStatus() === "source-mismatch") return "原文或渲染版本已变化，无法精确定位";
    if (citation.spans.length === 0 && !citation.legacyLocation)
      return "仅有检索时的引用内容，无法定位到原文";
    if (activeResolved()?.target === "historical" && !showingHistorical())
      return "当前版本无法精确定位此引用";
    if (locations().invalid.length > 0) return "原文或渲染版本已变化，无法精确定位";
    if (legacyLocationStatus() === "invalid") return "历史引用版本无法验证";
    if (
      locations().unavailable.length > 0 ||
      legacyLocationStatus() === "unavailable" ||
      citationFiles().length === 0
    )
      return "引用原文暂不可用";
    return undefined;
  });
  const measureFallback = () => {
    const element = fallbackContent;
    if (!element || fallbackExpanded()) return;
    setFallbackOverflowing(element.scrollHeight > element.clientHeight + 1);
  };
  createEffect(() => {
    activeReferenceKey();
    setEvidenceStatus("idle");
    setFallbackExpanded(false);
    setFallbackOverflowing(false);
  });
  createEffect(() => {
    if (!fallbackReason()) return;
    queueMicrotask(measureFallback);
  });
  return (
    <section class="min-h-0 flex h-full flex-col">
      <header class="workspace-evidence-header">
        <p class="workspace-eyebrow">会话证据</p>
        <h2>原文</h2>
      </header>
      <Show when={citationLoading()}>
        <p class="workspace-evidence-loading" role="status">
          正在加载引用原文…
        </p>
      </Show>
      <Show when={currentRevisionVerified()}>
        <p class="workspace-evidence-version-status" role="status">
          当前版本已精确验证
        </p>
      </Show>
      <Show when={activeResolved()?.target === "historical"}>
        <div class="workspace-evidence-version-status" role="status">
          <span>{showingHistorical() ? "可验证的上一版本" : "正在查看最新版本"}</span>
          <button
            type="button"
            class="workspace-trigger"
            onClick={() =>
              props.controller.setReferenceDocumentView(
                showingHistorical() ? "current" : "historical",
              )
            }
          >
            {showingHistorical() ? "查看最新版本" : "返回可验证的上一版本"}
          </button>
        </div>
      </Show>
      <Show when={fallbackReason()}>
        {(reason) => (
          <aside class="workspace-citation-fallback">
            <p class="workspace-eyebrow">引用内容</p>
            <p class="workspace-citation-fallback-reason">{reason()}</p>
            <p
              id="workspace-citation-fallback-content"
              ref={fallbackContent}
              class="workspace-citation-fallback-content"
              classList={{ "workspace-citation-fallback-expanded": fallbackExpanded() }}
            >
              {activeCitation()?.snapshot.text}
            </p>
            <div class="workspace-citation-fallback-actions">
              <Show when={fallbackOverflowing()}>
                <button
                  type="button"
                  class="workspace-citation-expand"
                  aria-expanded={fallbackExpanded()}
                  aria-controls="workspace-citation-fallback-content"
                  onClick={() => setFallbackExpanded((expanded) => !expanded)}
                >
                  {fallbackExpanded() ? "收起引用内容" : "展开引用内容"}
                </button>
              </Show>
              <Show when={failedCitationFiles().length > 0}>
                <button
                  type="button"
                  class="workspace-citation-retry"
                  onClick={() =>
                    void Promise.all(
                      failedCitationFiles().map((file) => props.controller.loadDocument(file.id)),
                    )
                  }
                >
                  重试
                </button>
              </Show>
            </div>
          </aside>
        )}
      </Show>
      <Show when={navigableSpanIndexes().length > 1}>
        <nav class="workspace-evidence-navigation" aria-label="引用原文范围">
          <button
            type="button"
            class="workspace-icon-button"
            aria-label="上一个引用范围"
            title="上一个引用范围"
            onClick={() => navigate(-1)}
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <span aria-live="polite">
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
      <div class="min-h-0 flex-1 overflow-y-auto p-3">
        <Show
          when={selectedFile()}
          fallback={<p class="workspace-empty">请选择文件或引用以预览原文。</p>}
        >
          {(file) => {
            const status = () => props.controller.documentStatus(file().id);
            return (
              <section class="overflow-hidden rounded-lg border border-slate-200">
                <header class="workspace-document-header">
                  <span class="workspace-document-title">{file().name}</span>
                  <small>{displayDocument()?.sections.length ?? 0} 个章节</small>
                  <span class="workspace-document-actions">
                    <a
                      class="workspace-icon-button"
                      href={downloadUrl(file())}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`下载 ${file().name}`}
                      title="下载原文件"
                    >
                      <Download size={16} aria-hidden="true" />
                    </a>
                    <button
                      type="button"
                      class="workspace-icon-button"
                      aria-label={`复制 ${file().name} 下载链接`}
                      title="复制下载链接"
                      onClick={() => void copyDownloadLink(file())}
                    >
                      <Copy size={16} aria-hidden="true" />
                    </button>
                  </span>
                  <input
                    ref={downloadLinkInput}
                    class="sr-only"
                    readonly
                    value={downloadUrl(file())}
                    aria-label={`${file().name} 下载链接`}
                  />
                  <Show when={downloadNotice()}>
                    <span class="sr-only" role="status">
                      {downloadNotice()}
                    </span>
                  </Show>
                </header>
                <div class="border-t border-slate-200 p-3">
                  <Show when={status() === "loading"}>
                    <p class="workspace-empty">正在加载原文…</p>
                  </Show>
                  <Show when={status() === "failed" && !activeCitation()}>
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
                      displayDocument()?.sections.length === 0
                    }
                  >
                    <p class="workspace-empty">原文中没有可显示的章节。</p>
                  </Show>
                  <For each={displayDocument()?.sections ?? []}>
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
                        const target = showingHistorical() ? "historical" : "current";
                        const valid = locations()
                          .resolved.filter(
                            (location) =>
                              location.target === target &&
                              (file().backendDocumentId === location.span.documentId ||
                                file().id === location.span.documentId) &&
                              location.span.sectionId === section.id,
                          )
                          .map((location) => location.span.rendered);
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
                      const evidenceKey = () =>
                        highlighted() && props.controller.state.activeReference
                          ? activeReferenceKey()
                          : undefined;
                      return (
                        <article
                          class="workspace-source-section"
                          classList={{ "workspace-highlight": highlighted() }}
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
                              evidence={sectionRanges()}
                              evidenceKey={evidenceKey()}
                              evidenceRef={props.evidenceRef}
                              onEvidenceStatus={(key, status) => {
                                if (key === evidenceKey()) setEvidenceStatus(status);
                              }}
                            />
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
