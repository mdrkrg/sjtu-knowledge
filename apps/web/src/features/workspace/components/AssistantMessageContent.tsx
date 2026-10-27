import { createEffect, onCleanup } from "solid-js";
import { LoaderCircle } from "@/lib/lucide";
import type { ChatMessage, CitationPoint } from "../model";
import { type MarkdownRenderSession, renderSafeMarkdown } from "./safeMarkdown";

interface CitationAnchor {
  marker: string;
  claimText: string;
  citation: CitationPoint;
}

const markerPrefix = (source: string): string => {
  let sequence = 0;
  let marker = "";
  do {
    marker = `\uE000workspace-citation-${sequence++}-`;
  } while (source.includes(marker));
  return marker;
};

const markdownDocument = (message: ChatMessage): { source: string; anchors: CitationAnchor[] } => {
  const visibleSource = message.content.map((part) => part.text).join("");
  const prefix = markerPrefix(visibleSource);
  const anchors: CitationAnchor[] = [];
  let source = "";
  for (const part of message.content) {
    source += part.text;
    if (part.type !== "claim") continue;
    for (const citation of part.citations) {
      const marker = `${prefix}${anchors.length}\uE001`;
      anchors.push({ marker, claimText: part.text, citation });
      source += marker;
    }
  }
  return { source, anchors };
};

const replaceAnchor = (
  root: HTMLElement,
  anchor: CitationAnchor,
  claimRef: (key: string, element: HTMLButtonElement | undefined) => void,
  onClaim: (citation: CitationPoint) => void,
): HTMLButtonElement | undefined => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    const index = text.data.indexOf(anchor.marker);
    if (index < 0) continue;
    const before = text.data.slice(0, index);
    const after = text.data.slice(index + anchor.marker.length);
    const button = document.createElement("button");
    const sentenceLabel =
      anchor.citation.referenceIds.length > 1
        ? `，${anchor.citation.referenceIds.length} 条引用`
        : "";
    button.type = "button";
    button.className = "workspace-citation select-none";
    button.dataset.citationKey = anchor.citation.key;
    button.setAttribute(
      "aria-label",
      `查看引用 ${anchor.citation.ordinal}：${anchor.claimText}${sentenceLabel}`,
    );
    button.setAttribute("aria-pressed", "false");
    button.textContent = String(anchor.citation.ordinal);
    button.addEventListener("click", () => onClaim(anchor.citation));
    text.replaceWith(before, button, after);
    claimRef(anchor.citation.key, button);
    return button;
  }
  return undefined;
};

export function AssistantMessageContent(props: {
  message: ChatMessage;
  activeCitationKey?: string;
  claimRef(key: string, element: HTMLButtonElement | undefined): void;
  onClaim(citation: CitationPoint): void;
  onEnhanced?(): void;
}) {
  let markdownRoot: HTMLDivElement | undefined;
  let registeredKeys: string[] = [];
  let renderSession: MarkdownRenderSession | undefined;
  const clearRefs = () => {
    for (const key of registeredKeys) props.claimRef(key, undefined);
    registeredKeys = [];
  };
  createEffect(() => {
    if (!markdownRoot) return;
    renderSession?.cancel();
    clearRefs();
    const documentValue = markdownDocument(props.message);
    const session = renderSafeMarkdown(markdownRoot, documentValue.source);
    renderSession = session;
    for (const anchor of documentValue.anchors) {
      const button = replaceAnchor(markdownRoot, anchor, props.claimRef, props.onClaim);
      if (button) registeredKeys.push(anchor.citation.key);
    }
    void session.enhance().then(() => {
      if (renderSession === session) props.onEnhanced?.();
    });
  });
  createEffect(() => {
    const activeCitationKey = props.activeCitationKey;
    if (!markdownRoot) return;
    for (const button of markdownRoot.querySelectorAll<HTMLButtonElement>(".workspace-citation")) {
      const active = button.dataset.citationKey === activeCitationKey;
      button.classList.toggle("workspace-citation-active", active);
      button.setAttribute("aria-pressed", String(active));
    }
  });
  onCleanup(() => {
    renderSession?.cancel();
    clearRefs();
  });
  const streaming = () => props.message.deliveryState === "streaming";
  return (
    <div class="workspace-assistant-content" aria-busy={streaming() ? "true" : undefined}>
      <div ref={markdownRoot} class="workspace-markdown workspace-assistant-markdown" />
      {streaming() && (
        <>
          <LoaderCircle class="workspace-response-spinner" size={16} aria-hidden="true" />
          <span class="sr-only" role="status" aria-live="polite">
            AI 正在回复，内容尚未完成
          </span>
        </>
      )}
    </div>
  );
}
