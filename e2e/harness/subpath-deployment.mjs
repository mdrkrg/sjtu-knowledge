import { spawn } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { createServer as createHttpServer, request as requestHttp } from "node:http";
import { createServer as createNetServer } from "node:net";
import path from "node:path";
import { chromium } from "@playwright/test";

const root = path.resolve(import.meta.dirname, "..", "..");
const sessionKey = randomBytes(32).toString("base64");
const vaultKey = randomBytes(32).toString("base64");
const ltiStateSecret = randomBytes(32).toString("base64");
const ltiPrivateKey = Buffer.from(
  generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
    format: "pem",
    type: "pkcs8",
  }),
).toString("base64");

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function run(command, args, environment = {}) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      env: { ...process.env, ...environment },
      stdio: "inherit",
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with ${code ?? signal}`));
    });
  });
}

async function availablePort() {
  const server = createNetServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : undefined;
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  if (!port) throw new Error("Could not reserve a smoke-test port");
  return port;
}

async function startReverseProxy(port, routes) {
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
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return server;
}

async function stopServer(server) {
  if (!server) return;
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}

function startApplication(directory, environment) {
  const child = spawn(process.execPath, [".output/server/index.mjs"], {
    cwd: path.join(root, directory),
    env: { ...process.env, NODE_ENV: "production", HOST: "127.0.0.1", ...environment },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  const collect = (chunk) => {
    output = `${output}${chunk}`.slice(-32_768);
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  return { child, output: () => output };
}

async function waitFor(url, application) {
  const deadline = Date.now() + 30_000;
  let lastError;
  while (Date.now() < deadline) {
    if (application.child.exitCode !== null) {
      throw new Error(`Application exited during startup\n${application.output()}`);
    }
    try {
      const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(2000) });
      if (response.status < 500) return;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Timed out waiting for ${url}: ${String(lastError)}\n${application.output()}`);
}

async function stopApplication(application) {
  if (application.child.exitCode !== null) return;
  application.child.kill("SIGTERM");
  const stopped = await Promise.race([
    new Promise((resolve) => application.child.once("exit", () => resolve(true))),
    new Promise((resolve) => setTimeout(() => resolve(false), 10_000)),
  ]);
  if (!stopped) application.child.kill("SIGKILL");
}

async function expectRedirect(url, location) {
  const response = await fetch(url, { redirect: "manual" });
  assert(response.status >= 300 && response.status < 400, `${url} returned ${response.status}`);
  assert(response.headers.get("location") === location, `${url} did not redirect to ${location}`);
}

async function expectAssets(baseUrl, basePath) {
  const response = await fetch(`${baseUrl}${basePath}/`);
  assert(response.status === 200, `${basePath}/ returned ${response.status}`);
  const html = await response.text();
  const assets = [...html.matchAll(/(?:href|src)="([^" ]+\/_build\/[^" ]+)"/gu)].map(
    (match) => match[1],
  );
  assert(assets.length > 0, `${basePath}/ did not render build assets`);
  assert(
    assets.every((asset) => asset.startsWith(`${basePath}/_build/`)),
    `${basePath}/ rendered an asset outside its base`,
  );
  for (const asset of assets.slice(0, 4)) {
    const assetResponse = await fetch(`${baseUrl}${asset}`);
    assert(assetResponse.status === 200, `${asset} returned ${assetResponse.status}`);
    assert(
      !assetResponse.headers.get("content-type")?.startsWith("text/html"),
      `${asset} returned the application HTML fallback`,
    );
  }
  return { headers: response.headers, html };
}

async function withBrowser(url, verify) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    const requests = [];
    page.on("request", (request) => requests.push(new URL(request.url()).pathname));
    page.on("console", (message) => {
      if (
        message.type() === "error" &&
        !message.text().startsWith("Failed to load resource: the server responded with a status of")
      ) {
        errors.push(message.text());
      }
    });
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await verify(page);
    assert(errors.length === 0, `Browser errors at ${url}: ${errors.join("; ")}`);
    return requests;
  } finally {
    await browser.close();
  }
}

async function smokeWeb() {
  const port = await availablePort();
  const origin = `http://127.0.0.1:${port}`;
  const application = startApplication("apps/web", {
    PORT: String(port),
    APP_PUBLIC_ORIGIN: origin,
    APP_SESSION_ENCRYPTION_KEY: sessionKey,
    DATABASE_URL: "postgresql://127.0.0.1:1/unavailable",
  });
  try {
    await waitFor(`${origin}/web/`, application);
    await expectRedirect(`${origin}/`, "/web/");
    await expectRedirect(`${origin}/api/auth/session`, "/web/api/auth/session");
    await expectAssets(origin, "/web");
    const session = await fetch(`${origin}/web/api/auth/session`);
    assert(session.status === 401, `web session endpoint returned ${session.status}`);
    await expectRedirect(
      `${origin}/web/api/auth/oauth/callback`,
      `${origin}/web/?oauth_error=oauth_invalid_state`,
    );
    const download = await fetch(
      `${origin}/web/api/documents/missing/download?workspace_id=missing`,
    );
    assert(download.status === 401, `web download endpoint returned ${download.status}`);
    const stream = await fetch(`${origin}/web/api/sessions/missing/messages`, {
      method: "POST",
      headers: { Origin: origin },
    });
    assert(stream.status === 401, `web stream endpoint returned ${stream.status}`);
    const requests = await withBrowser(`${origin}/web/`, async (page) => {
      await page.getByRole("textbox", { name: "邮箱" }).waitFor({ state: "visible" });
    });
    assert(requests.includes("/web/api/auth/session"), "web client request omitted the base");
    assert(application.output().includes('"event":"service.started"'), "web startup log missing");
  } finally {
    await stopApplication(application);
  }
}

async function smokePortal() {
  const port = await availablePort();
  const origin = `http://127.0.0.1:${port}`;
  const application = startApplication("apps/provisioning-web", {
    PORT: String(port),
    APP_PUBLIC_ORIGIN: origin,
    CANVAS_OAUTH_REDIRECT_URI: "",
    CANVAS_LTI_CLIENT_ID: "subpath-smoke-client",
    CANVAS_LTI_ISS: "https://canvas.example.edu",
    CANVAS_LTI_PRIVATE_KEY: ltiPrivateKey,
    CANVAS_LTI_STATE_SECRET: ltiStateSecret,
    DATABASE_URL: "postgresql://127.0.0.1:1/unavailable",
    VAULT_ENCRYPTION_KEY: vaultKey,
  });
  try {
    await waitFor(`${origin}/provisioning/`, application);
    await expectRedirect(`${origin}/`, "/provisioning/");
    await expectRedirect(`${origin}/authorize`, "/provisioning/authorize");
    await expectRedirect(`${origin}/provisioning/authorize`, "/provisioning/courses");
    await expectRedirect(`${origin}/api/courses`, "/provisioning/api/courses");
    await expectRedirect(
      `${origin}/provisioning/api/auth/canvas/callback`,
      "/provisioning/?error=invalid_callback",
    );
    const courses = await fetch(`${origin}/provisioning/api/courses`);
    assert(courses.status === 401, `portal courses endpoint returned ${courses.status}`);
    assert(courses.headers.has("x-request-id"), "portal API response omitted its request id");
    const jwks = await fetch(`${origin}/provisioning/api/lti/jwks`);
    assert(jwks.status === 500, `portal LTI JWKS endpoint returned ${jwks.status}`);
    assert(jwks.headers.get("cache-control") === "no-store", "portal LTI failure omitted no-store");
    assert(jwks.headers.has("x-request-id"), "portal LTI response omitted its request id");
    const { headers, html } = await expectAssets(origin, "/provisioning");
    assert(
      headers.get("content-security-policy") === "frame-ancestors https://canvas.example.edu",
      "portal response omitted its frame-ancestors policy",
    );
    assert(html.includes('href="/provisioning/courses"'), "portal router links omitted the base");
    assert(!html.includes("/provisioning//"), "portal router links contain a doubled slash");
    await withBrowser(`${origin}/provisioning/`, async (page) => {
      await page.getByRole("heading", { name: "课程供给门户", exact: true }).waitFor();
      const href = await page.getByRole("link", { name: "进入教师课程中心" }).getAttribute("href");
      assert(href === "/provisioning/courses", `portal client rendered ${href}`);
    });
  } finally {
    await stopApplication(application);
  }
}

async function smokeSharedOrigin() {
  const webPort = await availablePort();
  let portalPort = await availablePort();
  while (portalPort === webPort) portalPort = await availablePort();
  let proxyPort = await availablePort();
  while (proxyPort === webPort || proxyPort === portalPort) proxyPort = await availablePort();
  const origin = `http://127.0.0.1:${proxyPort}`;
  const web = startApplication("apps/web", {
    APP_PUBLIC_ORIGIN: origin,
    APP_SESSION_ENCRYPTION_KEY: sessionKey,
    DATABASE_URL: "postgresql://127.0.0.1:1/unavailable",
    PORT: String(webPort),
  });
  const portal = startApplication("apps/provisioning-web", {
    APP_PUBLIC_ORIGIN: origin,
    DATABASE_URL: "postgresql://127.0.0.1:1/unavailable",
    PORT: String(portalPort),
    VAULT_ENCRYPTION_KEY: vaultKey,
  });
  let proxy;
  try {
    proxy = await startReverseProxy(proxyPort, [
      { basePath: "/web", port: webPort },
      { basePath: "/provisioning", port: portalPort },
    ]);
    await waitFor(`${origin}/web/`, web);
    await waitFor(`${origin}/provisioning/`, portal);
    await expectAssets(origin, "/web");
    await expectAssets(origin, "/provisioning");
    const webSession = await fetch(`${origin}/web/api/auth/session`);
    assert(webSession.status === 401, `proxied web API returned ${webSession.status}`);
    const portalCourses = await fetch(`${origin}/provisioning/api/courses`);
    assert(portalCourses.status === 401, `proxied portal API returned ${portalCourses.status}`);
  } finally {
    await stopServer(proxy);
    await Promise.all([stopApplication(web), stopApplication(portal)]);
  }
}

await run("pnpm", [
  "--filter",
  "@sjtu-knowledge/weknora-sdk",
  "--filter",
  "@sjtu-knowledge/provisioning-core",
  "--filter",
  "@sjtu-knowledge/guide-utils",
  "run",
  "build",
]);
await run("pnpm", ["--filter", "@sjtu-knowledge/web", "run", "build"], {
  APP_BASE_PATH: "/web/",
});
await smokeWeb();
await run("pnpm", ["--filter", "@sjtu-knowledge/provisioning-web", "run", "build"], {
  APP_BASE_PATH: "/provisioning/",
});
await smokePortal();
await smokeSharedOrigin();
process.stdout.write("Subpath deployment smoke checks passed.\n");
