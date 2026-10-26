import { appAliases } from "@sjtu-knowledge/toolchain/vite";
import { browserVitestConfig } from "@sjtu-knowledge/toolchain/vitest";
import solid from "vite-plugin-solid";
import { defineConfig, mergeConfig } from "vitest/config";

const alias = appAliases(import.meta.dirname);

export default mergeConfig(
  browserVitestConfig,
  defineConfig({
    plugins: [solid()],
    resolve: { alias },
  }),
);
