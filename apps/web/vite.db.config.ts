import { appAliases } from "@sjtu-knowledge/toolchain/vite";
import solid from "vite-plugin-solid";
import { defineConfig } from "vitest/config";

const alias = appAliases(import.meta.dirname, { atStyledSystem: true });

export default defineConfig({
  plugins: [solid()],
  resolve: { alias },
  test: {
    fileParallelism: false,
    testTimeout: 30_000,
    environment: "jsdom",
    include: ["src/**/*.db.test.{ts,tsx}"],
  },
});
