import { appAliases } from "@sjtu-knowledge/toolchain/vite";
import { browserVitestConfig } from "@sjtu-knowledge/toolchain/vitest";
import solid from "vite-plugin-solid";
import { defineConfig, mergeConfig } from "vitest/config";

const alias = appAliases(import.meta.dirname, { atStyledSystem: true });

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
