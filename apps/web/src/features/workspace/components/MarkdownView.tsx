import DOMPurify from "dompurify";
import { marked } from "marked";
import { createEffect, onCleanup, onMount } from "solid-js";
import type { EvidenceSpan } from "@/shared/contracts";

export type EvidenceLocationStatus =
  | "idle"
  | "highlighted"
  | "source-mismatch"
  | "rendering-failed";

interface TextBoundary {
  node: Text;
  offset: number;
}

interface LocationScopes {
  actual: HTMLElement;
  shadow: HTMLElement;
}

const sanitize = (source: string): string =>
  DOMPurify.sanitize(marked.parse(source, { async: false }), {
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|\/)/i,
  });

const removeUnsafeImages = (root: HTMLElement): void => {
  for (const image of root.querySelectorAll("img")) {
    if (!image.src.startsWith(`${location.origin}/api/documents/`)) image.remove();
    else image.onerror = () => image.remove();
  }
};

const chooseSentinels = (source: string): [string, string] | undefined => {
  const sentinels: string[] = [];
  for (let code = 0xe000; code <= 0xf8ff && sentinels.length < 2; code += 1) {
    const candidate = String.fromCharCode(code);
    if (!source.includes(candidate)) sentinels.push(candidate);
  }
  const [start, end] = sentinels;
  return start && end ? [start, end] : undefined;
};

const locateBoundary = (
  root: HTMLElement,
  target: number,
  edge: "start" | "end",
): TextBoundary | undefined => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let consumed = 0;
  let last: Text | undefined;
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    const node = current as Text;
    const next = consumed + node.data.length;
    if ((edge === "start" && target < next) || (edge === "end" && target <= next)) {
      return { node, offset: target - consumed };
    }
    consumed = next;
    last = node;
  }
  return target === consumed && last ? { node: last, offset: last.data.length } : undefined;
};

const tableLocationScopes = (
  markdown: string,
  evidence: EvidenceSpan,
  actualRoot: HTMLElement,
  shadowRoot: HTMLElement,
): LocationScopes | undefined => {
  let cursor = 0;
  let tableIndex = 0;
  for (const token of marked.lexer(markdown)) {
    const tokenStart = markdown.indexOf(token.raw, cursor);
    if (tokenStart < 0) return undefined;
    const tokenEnd = tokenStart + token.raw.length;
    cursor = tokenEnd;
    if (token.type !== "table") continue;
    if (evidence.start < tokenStart || evidence.end > tokenEnd) {
      tableIndex += 1;
      continue;
    }

    const relativeStart = evidence.start - tokenStart;
    const relativeEnd = evidence.end - tokenStart;
    const lines = token.raw.split("\n");
    let lineStart = 0;
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const line = lines[lineIndex];
      if (line === undefined) return undefined;
      const lineEnd = lineStart + line.length;
      if (relativeStart >= lineStart && relativeEnd <= lineEnd) {
        if (lineIndex === 1) return undefined;
        const actualTable = actualRoot.querySelectorAll("table")[tableIndex];
        const shadowTable = shadowRoot.querySelectorAll("table")[tableIndex];
        const selector = lineIndex === 0 ? "thead > tr" : `tbody > tr:nth-child(${lineIndex - 1})`;
        const actual = actualTable?.querySelector<HTMLElement>(selector);
        const shadow = shadowTable?.querySelector<HTMLElement>(selector);
        return actual && shadow ? { actual, shadow } : undefined;
      }
      lineStart = lineEnd + 1;
    }
    return undefined;
  }
  return undefined;
};

const tableSafeRange = (
  markdown: string,
  evidence: EvidenceSpan,
): { start: number; end: number } => {
  const lineStart = markdown.lastIndexOf("\n", evidence.start - 1) + 1;
  const nextLine = markdown.indexOf("\n", evidence.end);
  const lineEnd = nextLine < 0 ? markdown.length : nextLine;
  let start = evidence.start;
  let end = evidence.end;
  if (evidence.start === lineStart) {
    while (start < end && (markdown[start] === "|" || /\s/u.test(markdown.charAt(start))))
      start += 1;
  }
  if (evidence.end === lineEnd) {
    while (end > start && (markdown[end - 1] === "|" || /\s/u.test(markdown.charAt(end - 1))))
      end -= 1;
  }
  return { start, end };
};

const markerOffsets = (
  shadow: HTMLElement,
  actual: HTMLElement,
  startSentinel: string,
  endSentinel: string,
): { start: number; end: number } | undefined => {
  const shadowText = shadow.textContent ?? "";
  const start = shadowText.indexOf(startSentinel);
  const rawEnd = shadowText.indexOf(endSentinel);
  if (
    start < 0 ||
    rawEnd <= start ||
    shadowText.lastIndexOf(startSentinel) !== start ||
    shadowText.lastIndexOf(endSentinel) !== rawEnd
  )
    return undefined;
  const withoutMarkers = shadowText.replace(startSentinel, "").replace(endSentinel, "");
  if (withoutMarkers !== (actual.textContent ?? "")) return undefined;
  return { start, end: rawEnd - startSentinel.length };
};

export function MarkdownView(props: {
  markdown: string;
  evidence?: EvidenceSpan;
  evidenceKey?: string;
  evidenceRef?(key: string, element: HTMLElement | undefined): void;
  onEvidenceStatus?(key: string, status: EvidenceLocationStatus): void;
}) {
  let element: HTMLDivElement | undefined;
  let registeredEvidenceKey: string | undefined;
  const clear = () => {
    if (registeredEvidenceKey) {
      props.evidenceRef?.(registeredEvidenceKey, undefined);
      registeredEvidenceKey = undefined;
    }
    props.onEvidenceStatus?.(props.evidenceKey ?? "", "idle");
  };
  const registerEvidence = (key: string, highlighted: HTMLElement) => {
    registeredEvidenceKey = key;
    props.evidenceRef?.(key, highlighted);
  };
  const reportFailure = (status: "source-mismatch" | "rendering-failed") =>
    props.onEvidenceStatus?.(props.evidenceKey ?? "", status);
  const render = () => {
    if (!element) return;
    clear();
    element.innerHTML = sanitize(props.markdown);
    removeUnsafeImages(element);

    const evidence = props.evidence;
    if (!evidence || !props.evidenceKey) return;
    if (
      evidence.start < 0 ||
      evidence.end <= evidence.start ||
      evidence.end > props.markdown.length ||
      props.markdown.slice(evidence.start, evidence.end) !== evidence.text
    ) {
      reportFailure("source-mismatch");
      return;
    }

    const sentinels = chooseSentinels(props.markdown);
    if (!sentinels) {
      reportFailure("rendering-failed");
      return;
    }
    const [startSentinel, endSentinel] = sentinels;
    const safeRange = tableSafeRange(props.markdown, evidence);
    if (safeRange.start >= safeRange.end) {
      reportFailure("rendering-failed");
      return;
    }
    const markedSource = `${props.markdown.slice(0, safeRange.start)}${startSentinel}${props.markdown.slice(safeRange.start, safeRange.end)}${endSentinel}${props.markdown.slice(safeRange.end)}`;
    const shadow = document.createElement("div");
    shadow.innerHTML = sanitize(markedSource);
    removeUnsafeImages(shadow);

    const scopes = tableLocationScopes(props.markdown, evidence, element, shadow) ?? {
      actual: element,
      shadow,
    };
    const offsets = markerOffsets(scopes.shadow, scopes.actual, startSentinel, endSentinel);
    if (!offsets) {
      reportFailure("rendering-failed");
      return;
    }
    const start = locateBoundary(scopes.actual, offsets.start, "start");
    const end = locateBoundary(scopes.actual, offsets.end, "end");
    if (!start || !end) {
      reportFailure("rendering-failed");
      return;
    }

    const startCell = start.node.parentElement?.closest("th, td");
    const endCell = end.node.parentElement?.closest("th, td");
    if (startCell && endCell && startCell !== endCell) {
      scopes.actual.classList.add("workspace-evidence-highlight");
      registerEvidence(props.evidenceKey, scopes.actual);
      props.onEvidenceStatus?.(props.evidenceKey, "highlighted");
      return;
    }

    try {
      const range = document.createRange();
      range.setStart(start.node, start.offset);
      range.setEnd(end.node, end.offset);
      if (range.collapsed) throw new Error("Empty evidence range");
      const fragment = range.extractContents();
      const mark = document.createElement("mark");
      mark.className = "workspace-evidence-highlight";
      mark.append(fragment);
      range.insertNode(mark);
      registerEvidence(props.evidenceKey, mark);
      props.onEvidenceStatus?.(props.evidenceKey, "highlighted");
    } catch {
      reportFailure("rendering-failed");
    }
  };
  onMount(render);
  createEffect(render);
  onCleanup(clear);
  return <div ref={element} class="workspace-markdown" />;
}
