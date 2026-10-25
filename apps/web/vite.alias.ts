import path from "node:path";
import type { AliasOptions } from "vite";

/**
 * Module aliases shared by the application build (vite.config.ts) and the test
 * build (vitest.config.ts) so tests resolve the same modules production does.
 */
export const alias: AliasOptions = [
  { find: "@", replacement: path.resolve(import.meta.dirname, "src") },
  {
    find: /^lucide-solid$/,
    replacement: path.resolve(import.meta.dirname, "src/lib/lucide.ts"),
  },
  { find: "@styled-system", replacement: path.resolve(import.meta.dirname, "styled-system") },
  { find: "styled-system", replacement: path.resolve(import.meta.dirname, "styled-system") },
];
