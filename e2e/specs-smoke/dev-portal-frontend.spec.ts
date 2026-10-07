import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { startPortalControl } from "../dev/portal-control.ts";
import { ensurePortAvailable } from "../harness/exec.ts";

for (const loadModule of [false, true]) {
  test(`native Node closes a cold Solid frontend ${loadModule ? "after a partial transform" : "before any requests"}`, async () => {
    const root = await mkdtemp(path.resolve(import.meta.dirname, "../dev/.portal-ui-test-native-"));
    try {
      await cp(path.resolve(import.meta.dirname, "../dev/portal-ui"), root, { recursive: true });
      const script = `
      const { startPortalControl } = await import("./dev/portal-control.ts");
      const control = await startPortalControl({
        port: 0, page: { portalOrigin: "http://127.0.0.1:4500", root: ${JSON.stringify(root)} },
        state: () => ({ mode: "interactive", courses: [] }), execute: async () => {},
      });
      try {
        if (${loadModule}) {
        const page = await fetch(control.origin);
        const cookie = page.headers.get("set-cookie").split(";")[0];
        await page.text();
        const module = await fetch(control.origin + "/main.tsx", { headers: { Cookie: cookie } });
        if (!module.ok || !(await module.text()).includes("App")) throw new Error("native transform failed");
        }
      } finally { await control.close(); }
      process.stdout.write("native frontend closed\\n");
    `;
      const result = await promisify(execFile)(
        process.execPath,
        ["--input-type=module", "-e", script],
        {
          cwd: path.resolve(import.meta.dirname, ".."),
          env: { ...process.env, NODE_ENV: "development" },
          timeout: 20_000,
        },
      );
      expect(result.stdout).toContain("native frontend closed");
      expect(result.stderr).not.toContain("unsettled top-level await");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}

test("Vite assets retain Host/Origin/session guards and cannot serve server code or env files", async () => {
  const cache = path.resolve(import.meta.dirname, "../node_modules/.cache");
  await mkdir(cache, { recursive: true });
  const root = await mkdtemp(path.join(cache, "portal-frontend-"));
  await writeFile(
    path.join(root, "index.html"),
    '<div data-origin="__PORTAL_ORIGIN__">console</div>',
  );
  await writeFile(path.join(root, "fixture.js"), "export const fixture = true;");
  await writeFile(path.join(root, ".env"), "VITE_PRIVATE_TEST=must-not-be-exposed\n");
  await writeFile(
    path.join(root, "vite.config.ts"),
    'export default { private: "must-not-be-exposed" };',
  );
  const control = await startPortalControl({
    port: 0,
    page: { portalOrigin: "http://127.0.0.1:4500", root },
    state: () => ({ mode: "interactive", courses: [] }),
    execute: async () => {},
  });
  try {
    const page = await fetch(control.origin);
    const cookie = page.headers.get("set-cookie")?.split(";")[0] ?? "";
    const html = await page.text();
    expect(html).toContain("http://127.0.0.1:4500");
    expect(html).toContain("/@vite/client");
    for (const file of ["/@vite/client", "/fixture.js"]) {
      expect((await fetch(`${control.origin}${file}`)).status).toBe(403);
      const asset = await fetch(`${control.origin}${file}`, { headers: { Cookie: cookie } });
      expect(asset.status).toBe(200);
      expect(asset.headers.get("access-control-allow-origin")).toBeNull();
      expect(await asset.text()).not.toContain("must-not-be-exposed");
      expect(
        (
          await fetch(`${control.origin}${file}`, {
            headers: { Cookie: cookie, Origin: "http://evil.local" },
          })
        ).status,
      ).toBe(403);
    }
    for (const file of [
      "/.env",
      "/vite.config.ts",
      `/@fs/${path.resolve(import.meta.dirname, "../dev/portal-config.ts")}`,
    ]) {
      const response = await fetch(`${control.origin}${file}`, { headers: { Cookie: cookie } });
      expect(response.status).toBe(403);
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    }
    expect(
      (await fetch(`${control.origin}/api/unknown`, { headers: { Cookie: cookie } })).status,
    ).toBe(404);
    const client = await (
      await fetch(`${control.origin}/@vite/client`, { headers: { Cookie: cookie } })
    ).text();
    const token = /const wsToken = "([^"]+)"/u.exec(client)?.[1];
    expect(token).toBeTruthy();
    const upgrade = (
      overrides: Record<string, string>,
      target = `/__portal_ui_hmr?token=${token}`,
    ) =>
      new Promise<boolean>((resolve, reject) => {
        const request = httpRequest(control.origin, {
          path: target,
          headers: {
            Origin: control.origin,
            Cookie: cookie,
            Connection: "Upgrade",
            Upgrade: "websocket",
            "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
            "Sec-WebSocket-Version": "13",
            "Sec-WebSocket-Protocol": "vite-hmr",
            ...overrides,
          },
        });
        request.on("upgrade", (_response, socket) => {
          socket.destroy();
          resolve(true);
        });
        request.on("error", (error: NodeJS.ErrnoException) => {
          if (error.code === "ECONNRESET") resolve(false);
          else reject(error);
        });
        request.on("response", (response) => {
          response.resume();
          resolve(false);
        });
        request.setTimeout(2000, () => request.destroy(new Error("HMR handshake timed out")));
        request.end();
      });
    expect(await upgrade({})).toBe(true);
    const invalid: Record<string, string>[] = [
      { Cookie: "" },
      { Origin: "http://evil.local" },
      { Host: "evil.local" },
    ];
    for (const headers of invalid) {
      expect(await upgrade(headers)).toBe(false);
    }
    expect(await upgrade({}, "http://[")).toBe(false);
    // Malformed upgrades neither poison HTTP handling nor prevent teardown.
    expect((await fetch(control.origin)).status).toBe(200);
  } finally {
    const port = Number(new URL(control.origin).port);
    await control.close();
    await ensurePortAvailable(port);
    await rm(root, { recursive: true, force: true });
  }
});

test("missing frontend entry closes the listener and does not prevent a subsequent start", async () => {
  const previous = await startPortalControl({
    port: 0,
    page: "fixture",
    state: () => ({ mode: "interactive", courses: [] }),
    execute: async () => {},
  });
  const port = Number(new URL(previous.origin).port);
  await previous.close();
  await expect(
    startPortalControl({
      port,
      page: {
        portalOrigin: "http://127.0.0.1:4500",
        root: path.join(os.tmpdir(), "missing-portal-frontend-entry"),
      },
      state: () => ({ mode: "interactive", courses: [] }),
      execute: async () => {},
    }),
  ).rejects.toThrow("ENOENT");
  await ensurePortAvailable(port);
});
