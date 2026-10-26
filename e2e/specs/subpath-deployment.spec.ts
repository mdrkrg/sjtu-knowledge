import { generateKeyPairSync, randomBytes } from "node:crypto";
import { createServer as createHttpServer, request as requestHttp, type Server } from "node:http";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { resolveConfig } from "../harness/config";
import {
  ensurePortAvailable,
  type ProcessHandle,
  run,
  startProcess,
  stopProcess,
  waitForUrl,
} from "../harness/exec";

const config = resolveConfig();
const webBasePath = "/web";
const portalBasePath = "/provisioning";
const sessionKey = randomBytes(32).toString("base64");
const vaultKey = randomBytes(32).toString("base64");
const ltiStateSecret = randomBytes(32).toString("base64");
const ltiPrivateKey = Buffer.from(
  generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
    format: "pem",
    type: "pkcs8",
  }),
).toString("base64");

interface ProxyRoute {
  basePath: string;
  port: number;
}

async function buildApplications(): Promise<void> {
  for (const [workspace, basePath] of [
    ["@sjtu-knowledge/web", webBasePath],
    ["@sjtu-knowledge/provisioning-web", portalBasePath],
  ] as const) {
    await run("pnpm", ["--filter", workspace, "run", "build"], {
      cwd: config.repoRoot,
      env: { ...process.env, APP_BASE_PATH: basePath },
      timeoutMs: 600_000,
    });
  }
}

function startApplication(
  name: string,
  directory: string,
  port: number,
  environment: NodeJS.ProcessEnv,
): ProcessHandle {
  return startProcess(name, process.execPath, [".output/server/index.mjs"], {
    cwd: path.join(config.repoRoot, directory),
    env: {
      ...process.env,
      NODE_ENV: "production",
      HOST: "127.0.0.1",
      PORT: String(port),
      ...environment,
    },
    logDir: config.logDir,
  });
}

async function startReverseProxy(port: number, routes: ProxyRoute[]): Promise<Server> {
  const server = createHttpServer((request, response) => {
    const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    const target = routes.find(
      (route) => pathname === route.basePath || pathname.startsWith(`${route.basePath}/`),
    );
    if (!target) {
      response.writeHead(404).end();
      return;
    }
    const upstream = requestHttp(
      {
        headers: request.headers,
        hostname: "127.0.0.1",
        method: request.method,
        path: request.url,
        port: target.port,
      },
      (upstreamResponse) => {
        response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers);
        upstreamResponse.pipe(response);
      },
    );
    upstream.on("error", (error) => {
      if (!response.headersSent) response.writeHead(502);
      response.end(String(error));
    });
    request.pipe(upstream);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return server;
}

async function stopServer(server: Server | undefined): Promise<void> {
  if (!server) return;
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}

async function expectRedirect(url: string, location: string): Promise<void> {
  const response = await fetch(url, { redirect: "manual" });
  expect(response.status).toBeGreaterThanOrEqual(300);
  expect(response.status).toBeLessThan(400);
  expect(response.headers.get("location")).toBe(location);
}

function observeBrowser(page: Page): {
  assetFailures: string[];
  browserErrors: string[];
  requests: string[];
} {
  const assetFailures: string[] = [];
  const browserErrors: string[] = [];
  const requests: string[] = [];
  page.on("request", (request) => requests.push(new URL(request.url()).pathname));
  page.on("response", (response) => {
    const pathname = new URL(response.url()).pathname;
    if (pathname.includes("/_build/") && response.status() !== 200) {
      assetFailures.push(`${pathname}: ${response.status()}`);
    }
  });
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      !message.text().startsWith("Failed to load resource: the server responded with a status of")
    ) {
      browserErrors.push(message.text());
    }
  });
  page.on("pageerror", (error) => browserErrors.push(error.message));
  return { assetFailures, browserErrors, requests };
}

/**
 * Production-build deployment smoke for the canonical `/web` + `/provisioning`
 * split. It always accompanies the source-mode LTI suite; `LTI_E2E_SUBPATH=1`
 * additionally runs that whole suite below the same application bases.
 */
test("production builds stay base-aware behind one shared origin", async ({ page }) => {
  test.skip(config.appMode !== "source", "production image tests use prebuilt artifacts");
  test.setTimeout(600_000);

  await buildApplications();

  const webPort = config.portBase + 120;
  const portalPort = config.portBase + 121;
  const proxyPort = config.portBase + 122;
  await Promise.all([webPort, portalPort, proxyPort].map(ensurePortAvailable));

  const origin = `http://127.0.0.1:${proxyPort}`;
  let web: ProcessHandle | undefined;
  let portal: ProcessHandle | undefined;
  let proxy: Server | undefined;
  try {
    web = startApplication("subpath-web", "apps/web", webPort, {
      APP_PUBLIC_ORIGIN: origin,
      APP_SESSION_ENCRYPTION_KEY: sessionKey,
      DATABASE_URL: "postgresql://127.0.0.1:1/unavailable",
    });
    portal = startApplication("subpath-portal", "apps/provisioning-web", portalPort, {
      APP_PUBLIC_ORIGIN: origin,
      CANVAS_OAUTH_REDIRECT_URI: "",
      CANVAS_LTI_CLIENT_ID: "subpath-smoke-client",
      CANVAS_LTI_ISS: "https://canvas.example.edu",
      CANVAS_LTI_PRIVATE_KEY: ltiPrivateKey,
      CANVAS_LTI_STATE_SECRET: ltiStateSecret,
      DATABASE_URL: "postgresql://127.0.0.1:1/unavailable",
      VAULT_ENCRYPTION_KEY: vaultKey,
    });
    await Promise.all([
      waitForUrl(`http://127.0.0.1:${webPort}${webBasePath}/`, 30_000, "production Web"),
      waitForUrl(`http://127.0.0.1:${portalPort}${portalBasePath}/`, 30_000, "production Portal"),
    ]);
    proxy = await startReverseProxy(proxyPort, [
      { basePath: webBasePath, port: webPort },
      { basePath: portalBasePath, port: portalPort },
    ]);

    await expectRedirect(`http://127.0.0.1:${webPort}/`, `${webBasePath}/`);
    await expectRedirect(
      `http://127.0.0.1:${webPort}/api/auth/session`,
      `${webBasePath}/api/auth/session`,
    );
    await expectRedirect(`http://127.0.0.1:${portalPort}/`, `${portalBasePath}/`);
    await expectRedirect(
      `http://127.0.0.1:${portalPort}/api/courses`,
      `${portalBasePath}/api/courses`,
    );

    const observation = observeBrowser(page);
    await page.goto(`${origin}${webBasePath}/`, { waitUntil: "domcontentloaded" });
    await page.getByRole("textbox", { name: "邮箱" }).waitFor({ state: "visible" });
    await page.goto(`${origin}${portalBasePath}/`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "课程知识库管理中心", exact: true }).waitFor();
    await expect(page.getByRole("link", { name: "进入课程知识库管理" })).toHaveAttribute(
      "href",
      `${portalBasePath}/courses`,
    );

    await expectRedirect(
      `${origin}${webBasePath}/api/auth/oauth/callback`,
      `${origin}${webBasePath}/?oauth_error=oauth_invalid_state`,
    );
    await expectRedirect(
      `${origin}${portalBasePath}/api/auth/canvas/callback`,
      `${portalBasePath}/?error=invalid_callback`,
    );
    expect((await fetch(`${origin}${webBasePath}/api/auth/session`)).status).toBe(401);
    expect((await fetch(`${origin}${portalBasePath}/api/courses`)).status).toBe(401);

    expect(observation.requests).toContain(`${webBasePath}/api/auth/session`);
    expect(
      observation.requests.some((request) => request.startsWith(`${webBasePath}/_build/`)),
    ).toBe(true);
    expect(
      observation.requests.some((request) => request.startsWith(`${portalBasePath}/_build/`)),
    ).toBe(true);
    expect(observation.assetFailures).toEqual([]);
    expect(observation.browserErrors).toEqual([]);
  } finally {
    await stopServer(proxy);
    await Promise.all(
      [web, portal]
        .filter((handle): handle is ProcessHandle => handle !== undefined)
        .map((handle) => stopProcess(handle)),
    );
  }
});
