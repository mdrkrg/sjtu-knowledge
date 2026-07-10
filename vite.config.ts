import path from "node:path";
import UnoCSS from "unocss/vite";
import solid from "vite-plugin-solid";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [solid(), UnoCSS()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "@styled-system": path.resolve(__dirname, "styled-system"),
      "styled-system": path.resolve(__dirname, "styled-system"),
    },
  },
  test: {
    environment: "jsdom",
  },
});
