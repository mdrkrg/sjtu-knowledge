import { nodeVitestConfig } from "@sjtu-knowledge/toolchain/vitest";
import { defineConfig, mergeConfig } from "vitest/config";

export default mergeConfig(
  nodeVitestConfig,
  defineConfig({
    test: {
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
  }),
);
