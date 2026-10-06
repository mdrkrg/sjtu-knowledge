import { defineRecipe } from "@pandacss/dev";

export const portalButton = defineRecipe({
  className: "portalButton",
  jsx: ["Button"],
  // Tones come from resources/signals, not only static JSX literals.
  staticCss: ["*"],
  base: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "7px",
    minHeight: "44px",
    paddingBlock: "sm",
    paddingInline: "12px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "transparent",
    borderRadius: "control",
    fontFamily: "inherit",
    fontSize: "inherit",
    lineHeight: "inherit",
    fontWeight: 600,
    textDecoration: "none",
    cursor: "pointer",
    opacity: 1,
    outlineOffset: "3px",
    _disabled: { cursor: "not-allowed", opacity: 0.55 },
    _focusVisible: { outlineColor: "primary", outlineStyle: "solid", outlineWidth: "2px" },
  },
  variants: {
    tone: {
      primary: { color: "surface", backgroundColor: "primary" },
      danger: { color: "surface", backgroundColor: "danger" },
      quiet: { color: "controlText", borderColor: "controlBorder", backgroundColor: "surface" },
    },
  },
  defaultVariants: { tone: "primary" },
});

export const portalBadge = defineRecipe({
  className: "portalBadge",
  staticCss: ["*"],
  base: {
    display: "inline-flex",
    alignItems: "center",
    flexShrink: 0,
    gap: "6px",
    width: "fit-content",
    paddingBlock: "2px",
    paddingInline: "6px",
    borderRadius: "control",
    fontSize: "0.82rem",
    fontWeight: 600,
  },
  variants: {
    tone: {
      neutral: { color: "neutral" },
      info: { color: "info" },
      success: { color: "success" },
      warning: { color: "warning", backgroundColor: "warningSurface" },
      danger: { color: "danger", backgroundColor: "dangerSurface" },
    },
  },
  defaultVariants: { tone: "neutral" },
});

export const portalAlert = defineRecipe({
  className: "portalAlert",
  staticCss: ["*"],
  base: {
    display: "flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: "10px",
    marginBlock: "12px",
    paddingBlock: "12px",
    paddingInline: "12px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderRadius: "control",
    overflowWrap: "anywhere",
  },
  variants: {
    tone: {
      info: { color: "info", borderColor: "infoBorder", backgroundColor: "infoSurface" },
      warning: {
        color: "warningText",
        borderColor: "warningBorder",
        backgroundColor: "warningAlertSurface",
      },
      danger: {
        color: "dangerText",
        borderColor: "dangerBorder",
        backgroundColor: "dangerAlertSurface",
      },
    },
  },
  defaultVariants: { tone: "info" },
});
