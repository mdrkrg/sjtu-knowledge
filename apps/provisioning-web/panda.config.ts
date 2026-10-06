import { defineConfig } from "@pandacss/dev";
import { globalCss } from "./src/styles/global";
import { portalAlert, portalBadge, portalButton } from "./src/styles/recipes";

export default defineConfig({
  preflight: false,
  presets: [],
  jsxFramework: "solid",
  include: ["./src/**/*.{ts,tsx}"],
  outdir: "styled-system",
  globalCss,
  conditions: {
    extend: {
      tablet: "@media (max-width: 900px)",
      phone: "@media (max-width: 580px)",
      reduceMotion: "@media (prefers-reduced-motion: reduce)",
    },
  },
  theme: {
    extend: {
      tokens: {
        colors: {
          text: { value: "#162033" },
          muted: { value: "#667085" },
          primary: { value: "#2457c5" },
          border: { value: "#dce3ef" },
          surface: { value: "#fff" },
          page: { value: "#f6f7f9" },
          document: { value: "#f5f7fb" },
          danger: { value: "#b42318" },
          controlText: { value: "#344054" },
          controlBorder: { value: "#d0d5dd" },
          neutral: { value: "#475467" },
          info: { value: "#175cd3" },
          success: { value: "#067647" },
          warning: { value: "#9a5b00" },
          warningSurface: { value: "#fff4d9" },
          dangerSurface: { value: "#ffebe9" },
          infoBorder: { value: "#b2ccff" },
          infoSurface: { value: "#eff6ff" },
          warningText: { value: "#7a4b00" },
          warningBorder: { value: "#fedf89" },
          warningAlertSurface: { value: "#fffaeb" },
          dangerText: { value: "#912018" },
          dangerBorder: { value: "#fda29b" },
          dangerAlertSurface: { value: "#fff1f0" },
          description: { value: "#5b6578" },
          heading: { value: "#39445a" },
          separator: { value: "#e7ebf1" },
          inputBorder: { value: "#cfd6e2" },
          selectedBorder: { value: "#84adff" },
          soft: { value: "#f9fafc" },
        },
        spacing: {
          xs: { value: "4px" },
          sm: { value: "8px" },
          md: { value: "16px" },
          lg: { value: "24px" },
          page: { value: "28px" },
        },
        radii: { control: { value: "4px" }, panel: { value: "8px" } },
      },
      recipes: { portalButton, portalBadge, portalAlert },
      keyframes: { "portal-spin": { to: { transform: "rotate(360deg)" } } },
    },
  },
});
