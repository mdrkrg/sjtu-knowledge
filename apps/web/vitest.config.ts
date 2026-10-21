import path from "node:path";
import solid from "vite-plugin-solid";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [solid()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "@styled-system": path.resolve(import.meta.dirname, "styled-system"),
      "styled-system": path.resolve(import.meta.dirname, "styled-system"),
    },
  },
  test: {
    fileParallelism: false,
    testTimeout: process.env.CI ? 30_000 : 5_000,
    retry: 0,
    environment: "jsdom",
    setupFiles: ["../../scripts/hermetic-guard.ts"],
    exclude: ["src/**/*.db.test.{ts,tsx}", "tests/browser/**", "node_modules/**", "dist/**"],
    coverage: {
      provider: "istanbul",
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/**/*.test.{ts,tsx}",
        "src/**/testHelpers.{ts,tsx}",
        "src/components/ui/**",
        "src/app.tsx",
        "src/entry-*.tsx",
        "src/theme/**",
        "src/server/db/schema.ts",
      ],
      reporter: ["text", "html", "lcov"],
    },
  },
});
