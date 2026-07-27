import path from "node:path";
import solid from "vite-plugin-solid";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [solid()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "@styled-system": path.resolve(__dirname, "styled-system"),
      "styled-system": path.resolve(__dirname, "styled-system"),
    },
  },
  test: {
    environment: "jsdom",
    coverage: {
      provider: "istanbul",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/app.tsx", "src/entry-*.tsx", "src/theme/**"],
      reporter: ["text", "html", "lcov"],
      thresholds: {
        statements: 70,
        branches: 60,
        functions: 65,
        lines: 75,
      },
    },
  },
});
