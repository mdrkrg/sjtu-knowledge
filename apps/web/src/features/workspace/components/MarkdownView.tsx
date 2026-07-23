import DOMPurify from "dompurify";
import { marked } from "marked";
import { createEffect, onCleanup, onMount } from "solid-js";
import type { EvidenceSpan } from "@/shared/contracts";

const startSentinel = "\uE000";
const endSentinel = "\uE001";

export function MarkdownView(props: {
  markdown: string;
  evidence?: EvidenceSpan;
  evidenceKey?: string;
  evidenceRef?(key: string, element: HTMLElement | undefined): void;
  onEvidenceStatus?(key: string, status: "idle" | "highlighted" | "unlocatable"): void;
}) {
  let element: HTMLDivElement | undefined;
  const clear = () => {
    if (props.evidenceKey) props.evidenceRef?.(props.evidenceKey, undefined);
    props.onEvidenceStatus?.(props.evidenceKey ?? "", "idle");
  };
  const render = () => {
    if (!element) return;
    clear();
    const evidence = props.evidence;
    if (
      evidence &&
      (evidence.start < 0 ||
        evidence.end <= evidence.start ||
        evidence.end > props.markdown.length ||
        props.markdown.slice(evidence.start, evidence.end) !== evidence.text)
    ) {
      element.innerHTML = DOMPurify.sanitize(marked.parse(props.markdown, { async: false }), {
        ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|\/)/i,
      });
      props.onEvidenceStatus?.(props.evidenceKey ?? "", "unlocatable");
      return;
    }
    const source = evidence
      ? `${props.markdown.slice(0, evidence.start)}${startSentinel}${props.markdown.slice(evidence.start, evidence.end)}${endSentinel}${props.markdown.slice(evidence.end)}`
      : props.markdown;
    element.innerHTML = DOMPurify.sanitize(marked.parse(source, { async: false }), {
      ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|\/)/i,
    });
    for (const image of element.querySelectorAll("img")) {
      if (!image.src.startsWith(`${location.origin}/api/documents/`)) image.remove();
      else image.onerror = () => image.remove();
    }
    if (!evidence || !props.evidenceRef || !props.evidenceKey) return;
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let start: { node: Text; offset: number } | undefined;
    let end: { node: Text; offset: number } | undefined;
    const sentinelNodes: Text[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node as Text;
      const startOffset = text.data.indexOf(startSentinel);
      const endOffset = text.data.indexOf(endSentinel);
      if (startOffset >= 0) start = { node: text, offset: startOffset };
      if (endOffset >= 0) end = { node: text, offset: endOffset };
      if (startOffset >= 0 || endOffset >= 0) sentinelNodes.push(text);
    }
    const removeSentinels = () => {
      for (const node of sentinelNodes)
        node.data = node.data.replaceAll(startSentinel, "").replaceAll(endSentinel, "");
    };
    if (!start || !end || (start.node === end.node && start.offset >= end.offset)) {
      removeSentinels();
      props.onEvidenceStatus?.(props.evidenceKey, "unlocatable");
      return;
    }
    try {
      const range = document.createRange();
      range.setEnd(end.node, end.offset);
      range.setStart(start.node, start.offset + 1);
      if (range.collapsed) throw new Error("Empty evidence range");
      const fragment = range.extractContents();
      const mark = document.createElement("mark");
      mark.className = "workspace-evidence-highlight";
      mark.append(fragment);
      range.insertNode(mark);
      removeSentinels();
      props.evidenceRef(props.evidenceKey, mark);
      props.onEvidenceStatus?.(props.evidenceKey, "highlighted");
    } catch {
      removeSentinels();
      props.onEvidenceStatus?.(props.evidenceKey, "unlocatable");
    }
  };
  onMount(render);
  createEffect(render);
  onCleanup(clear);
  return <div ref={element} class="workspace-markdown" />;
}
