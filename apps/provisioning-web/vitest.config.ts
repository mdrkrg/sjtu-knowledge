import { browserVitestConfig } from "@sjtu-knowledge/toolchain/vitest";
import solid from "vite-plugin-solid";
import { defineConfig, mergeConfig } from "vitest/config";
import { alias } from "./vite.alias.ts";

export default mergeConfig(
  browserVitestConfig,
  defineConfig({
    plugins: [solid()],
    resolve: { alias },
  }),
);
