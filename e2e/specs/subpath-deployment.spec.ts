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
const portalBasePath = "/provisioning";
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

async function buildPortal(): Promise<void> {
  await run("pnpm", ["--filter", "@sjtu-knowledge/provisioning-web", "run", "build"], {
    cwd: config.repoRoot,
    env: { ...process.env, APP_BASE_PATH: portalBasePath },
    timeoutMs: 600_000,
  });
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
 * Production-build deployment smoke for the Portal's `/provisioning` prefix.
 * `LTI_E2E_SUBPATH=1` also runs the source-mode LTI suite under that prefix.
 */
test("the production Portal stays base-aware behind a reverse proxy", async ({ page }) => {
  test.skip(config.appMode !== "source", "production image tests use prebuilt artifacts");
  test.setTimeout(600_000);

  await buildPortal();

  const portalPort = config.portBase + 121;
  const proxyPort = config.portBase + 122;
  await Promise.all([portalPort, proxyPort].map(ensurePortAvailable));

  const origin = `http://127.0.0.1:${proxyPort}`;
  let portal: ProcessHandle | undefined;
  let proxy: Server | undefined;
  try {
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
    await waitForUrl(
      `http://127.0.0.1:${portalPort}${portalBasePath}/`,
      30_000,
      "production Portal",
    );
    proxy = await startReverseProxy(proxyPort, [{ basePath: portalBasePath, port: portalPort }]);

    await expectRedirect(`http://127.0.0.1:${portalPort}/`, `${portalBasePath}/`);
    await expectRedirect(
      `http://127.0.0.1:${portalPort}/api/courses`,
      `${portalBasePath}/api/courses`,
    );

    const observation = observeBrowser(page);
    await page.goto(`${origin}${portalBasePath}/`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "课程知识库管理中心", exact: true }).waitFor();
    await expect(page.getByRole("link", { name: "进入课程知识库管理" })).toHaveAttribute(
      "href",
      `${portalBasePath}/courses`,
    );

    await expectRedirect(
      `${origin}${portalBasePath}/api/auth/canvas/callback`,
      `${portalBasePath}/?error=invalid_callback`,
    );
    expect((await fetch(`${origin}${portalBasePath}/api/courses`)).status).toBe(401);

    expect(
      observation.requests.some((request) => request.startsWith(`${portalBasePath}/_build/`)),
    ).toBe(true);
    expect(observation.assetFailures).toEqual([]);
    expect(observation.browserErrors).toEqual([]);
  } finally {
    await stopServer(proxy);
    if (portal) await stopProcess(portal);
  }
});
