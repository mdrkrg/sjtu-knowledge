import DOMPurify from "dompurify";
import { marked } from "marked";
import { createEffect, onCleanup, onMount } from "solid-js";

export function MarkdownView(props: {
  markdown: string;
  evidence?: string;
  evidenceKey?: string;
  evidenceRef?(key: string, element: HTMLElement | undefined): void;
}) {
  let element: HTMLDivElement | undefined;
  const render = () => {
    if (!element) return;
    element.innerHTML = DOMPurify.sanitize(marked.parse(props.markdown, { async: false }), {
      ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|\/)/i,
    });
    for (const image of element.querySelectorAll("img")) {
      if (!image.src.startsWith(`${location.origin}/api/documents/`)) image.remove();
      else image.onerror = () => image.remove();
    }
    const evidence = props.evidence;
    if (!evidence || !props.evidenceRef || !props.evidenceKey) return;
    const nodes: Text[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
    const fullText = nodes.map((node) => node.data).join("");
    const start = fullText.indexOf(evidence);
    if (start < 0 || fullText.indexOf(evidence, start + evidence.length) >= 0) return;
    let offset = 0;
    for (const node of nodes) {
      const end = offset + node.data.length;
      if (start >= offset && start + evidence.length <= end) {
        const range = document.createRange();
        range.setStart(node, start - offset);
        range.setEnd(node, start + evidence.length - offset);
        const mark = document.createElement("mark");
        mark.className = "workspace-evidence-highlight";
        range.surroundContents(mark);
        props.evidenceRef(props.evidenceKey, mark);
        return;
      }
      offset = end;
    }
  };
  onMount(render);
  createEffect(render);
  onCleanup(() => props.evidenceRef?.(props.evidenceKey ?? "", undefined));
  return <div ref={element} class="workspace-markdown" />;
}
