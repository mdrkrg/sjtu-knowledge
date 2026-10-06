import { defineGlobalStyles } from "@pandacss/dev";

// Preserve the document baseline, including Ark/HTML hidden semantics.
export const globalCss = defineGlobalStyles({
  "*, ::before, ::after": {
    boxSizing: "border-box",
    margin: 0,
    padding: 0,
    borderWidth: 0,
    borderStyle: "solid",
  },
  html: {
    lineHeight: 1.5,
    WebkitTextSizeAdjust: "100%",
    WebkitFontSmoothing: "antialiased",
    MozOsxFontSmoothing: "grayscale",
    tabSize: 4,
    WebkitTapHighlightColor: "transparent",
  },
  body: { lineHeight: "inherit" },
  "h1, h2, h3, h4, h5, h6": { fontSize: "inherit", fontWeight: "inherit", textWrap: "balance" },
  "p, h1, h2, h3, h4, h5, h6": { overflowWrap: "break-word" },
  "ol, ul": { listStyle: "none" },
  "button, input, select, textarea": {
    font: "inherit",
    color: "inherit",
    background: "transparent",
  },
  a: { textDecoration: "inherit", color: "primary" },
  "svg, img": { display: "block", verticalAlign: "middle" },
  small: { fontSize: "80%" },
  strong: { fontWeight: "bolder" },
  "[hidden]": { display: "none !important" },
  ":root": {
    colorScheme: "light",
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
    color: "text",
    background: "document",
  },
});
