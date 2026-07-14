import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listener } from "./.output/server/index.mjs";

const directory = path.dirname(fileURLToPath(import.meta.url));
const publicDirectory = path.join(directory, ".output", "public");
const contentTypes = new Map([
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".woff2", "font/woff2"],
]);

createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  if (url.pathname.startsWith("/_build/")) {
    const assetPath = path.resolve(publicDirectory, `.${url.pathname}`);
    if (assetPath.startsWith(`${publicDirectory}${path.sep}`)) {
      try {
        const asset = await readFile(assetPath);
        response.writeHead(200, {
          "cache-control": "public, immutable, max-age=31536000",
          "content-type": contentTypes.get(path.extname(assetPath)) ?? "application/octet-stream",
        });
        response.end(asset);
        return;
      } catch {
        // The SolidStart listener provides the standard application response.
      }
    }
  }
  listener(request, response);
}).listen(Number(process.env.PORT ?? 3000), "0.0.0.0");
