import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    retry: 0,
    setupFiles: ["../../scripts/hermetic-guard.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts"],
      reporter: ["text", "html", "lcov"],
      thresholds: {
        statements: 90,
        branches: 85,
        functions: 95,
        lines: 90,
      },
    },
  },
});
