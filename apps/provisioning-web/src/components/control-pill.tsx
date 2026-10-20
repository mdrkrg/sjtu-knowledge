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
  borderColor: "text",
  borderBottomColor: "text",
  borderRadius: "control",
  backgroundColor: "controlText",
  boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.22)",
  color: "surface",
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
