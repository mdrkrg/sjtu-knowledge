import solid from "vite-plugin-solid";
import { defineConfig } from "vitest/config";
import { vitestPreset } from "../../scripts/vitest.preset.mts";
import { alias } from "./vite.alias.ts";

export default defineConfig({
  plugins: [solid()],
  resolve: { alias },
  test: vitestPreset,
});
