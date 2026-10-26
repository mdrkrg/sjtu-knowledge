import { nodeVitestConfig } from "@sjtu-knowledge/toolchain/vitest";
import { defineConfig, mergeConfig } from "vitest/config";

export default mergeConfig(
  nodeVitestConfig,
  defineConfig({
    test: {
      coverage: {
        provider: "v8",
        include: ["src/**/*.ts"],
        exclude: ["src/**/*.test.ts", "src/main.ts", "src/test/**"],
      },
    },
  }),
);
