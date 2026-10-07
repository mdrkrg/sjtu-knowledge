import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { startPortalControl } from "../dev/portal-control.ts";

test("Vite serves the console without HMR or access to server files", async () => {
  const cache = path.resolve(import.meta.dirname, "../node_modules/.cache");
  await mkdir(cache, { recursive: true });
  const root = await mkdtemp(path.join(cache, "portal-frontend-"));
  await writeFile(
    path.join(root, "index.html"),
    '<div data-origin="__PORTAL_ORIGIN__">console</div>',
  );
  await writeFile(
    path.join(root, "fixture.js"),
    "export const value = import.meta.env.VITE_PRIVATE_TEST;",
  );
  await writeFile(path.join(root, ".env"), "VITE_PRIVATE_TEST=must-not-be-exposed\n");
  const control = await startPortalControl({
    port: 0,
    page: { portalOrigin: "http://127.0.0.1:4500", root },
    state: () => ({ mode: "interactive", courses: [] }),
    execute: async () => {},
  });
  try {
    const rootResponse = await fetch(control.origin);
    const cookie = rootResponse.headers.get("set-cookie")?.split(";")[0] ?? "";
    const html = await rootResponse.text();
    expect(html).toContain("http://127.0.0.1:4500");
    expect(html).not.toContain("/@vite/client");
    expect((await fetch(`${control.origin}/fixture.js`)).status).toBe(403);
    const assetResponse = await fetch(`${control.origin}/fixture.js`, {
      headers: { Cookie: cookie },
    });
    expect(assetResponse.status).toBe(200);
    expect(await assetResponse.text()).not.toContain("must-not-be-exposed");
    for (const file of [
      "/.env",
      `/@fs/${path.resolve(import.meta.dirname, "../dev/portal-config.ts")}`,
    ]) {
      const response = await fetch(`${control.origin}${file}`, { headers: { Cookie: cookie } });
      expect(response.status).toBe(403);
    }
  } finally {
    await control.close();
    await rm(root, { recursive: true, force: true });
  }
});
