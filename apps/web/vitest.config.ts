import { browserVitestConfig } from "@sjtu-knowledge/toolchain/vitest";
import solid from "vite-plugin-solid";
import { defineConfig, mergeConfig } from "vitest/config";
import { alias } from "./vite.alias.ts";

export default mergeConfig(
  browserVitestConfig,
  defineConfig({
    plugins: [solid()],
    resolve: { alias },
    test: {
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
  }),
);
