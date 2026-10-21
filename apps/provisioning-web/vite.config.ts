import { solidStart } from "@solidjs/start/config";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";
import { alias } from "./vite.alias.ts";

const base = resolveBase(process.env.APP_BASE_PATH);

function resolveBase(value: string | undefined): string {
  const configured = value?.trim() || "/";
  if (!configured.startsWith("/") || configured.startsWith("//") || /[?#\\]/u.test(configured)) {
    throw new Error("APP_BASE_PATH must be an absolute URL path");
  }
  const pathname = configured.replace(/\/+$/u, "") || "/";
  return pathname === "/" ? "/" : `${pathname}/`;
}

export default defineConfig({
  base,
  plugins: [
    solidStart({
      middleware: "./src/middleware/index.ts",
    }),
    nitro(),
  ],
  resolve: { alias },
  nitro: { baseURL: base, preset: "node_server" },
});
