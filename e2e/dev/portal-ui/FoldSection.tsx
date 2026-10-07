import type { JSX } from "solid-js";

export function FoldSection(props: {
  id: string;
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  class?: string;
  children: JSX.Element;
}) {
  return (
    <section id={props.id} class={`fold-section ${props.class ?? ""}`}>
      <button
        id={`${props.id}-trigger`}
        class="fold-trigger"
        type="button"
        aria-expanded={props.open}
        aria-controls={`${props.id}-content`}
        onClick={() => props.onOpenChange(!props.open)}
      >
        <span class="fold-indicator" data-state={props.open ? "open" : "closed"} aria-hidden="true">
          ▸
        </span>
        {props.title}
      </button>
      <div id={`${props.id}-content`} class="fold-content" hidden={!props.open}>
        {props.children}
      </div>
    </section>
  );
}
