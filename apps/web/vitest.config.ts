import solid from "vite-plugin-solid";
import { defineConfig } from "vitest/config";
import { vitestPreset } from "../../scripts/vitest.preset.mts";
import { alias } from "./vite.alias.ts";

export default defineConfig({
  plugins: [solid()],
  resolve: { alias },
  test: {
    ...vitestPreset,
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
