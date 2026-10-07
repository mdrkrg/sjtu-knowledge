import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import solid from "vite-plugin-solid";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [solid({ hot: false })],
  appType: "custom",
  envDir: false,
  envPrefix: [],
  clearScreen: false,
  build: {
    outDir: fileURLToPath(new URL("../../dist/portal-ui", import.meta.url)),
    emptyOutDir: true,
  },
  server: {
    cors: false,
    hmr: false,
    ws: false,
    fs: {
      strict: true,
      allow: [
        fileURLToPath(new URL(".", import.meta.url)),
        path.resolve(fileURLToPath(new URL("../../node_modules", import.meta.url))),
        path.resolve(fileURLToPath(new URL("../../../node_modules", import.meta.url))),
      ],
      deny: [
        "**/.env",
        "**/.env.*",
        "**/*.{crt,pem,key}",
        "**/.git/**",
        "**/vite.config.*",
        "**/tsconfig*.json",
      ],
    },
  },
});
