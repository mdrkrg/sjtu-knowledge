import type { ParentProps } from "solid-js";
import { css } from "styled-system/css";

const controlPill = css({
  display: "inline-block",
  marginInline: "3px",
  paddingBlock: "1px",
  paddingInline: "7px",
  borderWidth: "1px",
  borderBottomWidth: "3px",
  borderStyle: "solid",
  borderColor: "gray.12",
  borderBottomColor: "gray.9",
  borderRadius: "l1",
  backgroundColor: "gray.12",
  color: "gray.1",
  fontSize: "0.875em",
  fontWeight: 700,
  letterSpacing: "0.01em",
  lineHeight: "inherit",
  userSelect: "text",
  verticalAlign: "baseline",
  whiteSpace: "nowrap",
});

/** A visual reference to a non-interactive control whose label appears elsewhere in the UI. */
export function ControlPill(props: ParentProps) {
  return (
    <span class={controlPill} data-control-pill>
      {props.children}
    </span>
  );
}
