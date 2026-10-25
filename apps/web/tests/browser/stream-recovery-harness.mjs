import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appPort = 4273;
const weKnoraPort = 4274;
const openAiPort = 4275;
const appDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const validModes = new Set(["before-first", "partial", "complete"]);
const state = {
  nextMode: "complete",
  answerRequests: [],
  logs: [],
};
const heldResponses = new Set();

const user = {
  id: "e2e-user",
  username: "Stream Recovery",
  email: "stream-recovery@example.test",
  tenant_id: 1,
  is_active: true,
  can_access_all_tenants: false,
  is_system_admin: false,
  avatar: "",
  preferences: {},
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
};
const workspace = {
  id: 1,
  name: "Stream Recovery Workspace",
  description: "",
  status: "active",
  business: "Testing",
  storage_quota: 1024,
  storage_used: 0,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
};
const memberships = [{ tenant_id: 1, tenant_name: workspace.name, role: "owner" }];
const currentUser = {
  user,
  tenant: workspace,
  memberships,
  tenant_required: false,
  capabilities: { can_create_tenant: false },
};
const loginResponse = {
  success: true,
  user,
  active_tenant: workspace,
  memberships,
  token: "e2e-access-token",
  refresh_token: "e2e-refresh-token",
};

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

async function body(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const value = Buffer.concat(chunks).toString("utf8");
  return value ? JSON.parse(value) : {};
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
}

function close(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

function createWeKnoraServer() {
  return createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", `http://127.0.0.1:${weKnoraPort}`);
    const route = `${request.method} ${url.pathname}`;
    if (route === "GET /api/v1/auth/oidc/config") return json(response, 200, { enabled: false });
    if (route === "POST /api/v1/auth/login") {
      const input = await body(request);
      if (
        input.email !== "stream-recovery@example.test" ||
        input.password !== "stream-recovery-password"
      )
        return json(response, 401, { success: false, message: "Invalid credentials" });
      return json(response, 200, loginResponse);
    }
    if (route === "POST /api/v1/auth/refresh")
      return json(response, 200, {
        success: true,
        access_token: "e2e-access-token",
        refresh_token: "e2e-refresh-token",
      });
    if (route === "POST /api/v1/auth/switch-tenant") return json(response, 200, loginResponse);
    if (route === "GET /api/v1/auth/me")
      return json(response, 200, { success: true, data: currentUser });
    if (route === "GET /api/v1/tenants/1")
      return json(response, 200, { success: true, data: workspace });
    if (route === "GET /api/v1/knowledge-bases")
      return json(response, 200, { success: true, data: [] });
    return json(response, 404, { success: false, message: `Unexpected E2E route: ${route}` });
  });
}

function publicState() {
  return {
    nextMode: state.nextMode,
    answerRequests: state.answerRequests,
    logs: state.logs,
  };
}

function createOpenAiServer() {
  return createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", `http://127.0.0.1:${openAiPort}`);
    if (request.method === "POST" && url.pathname === "/__control/mode") {
      const input = await body(request);
      if (!validModes.has(input.mode)) return json(response, 400, { error: "Invalid mode" });
      state.nextMode = input.mode;
      return json(response, 200, publicState());
    }
    if (request.method === "GET" && url.pathname === "/__control/state")
      return json(response, 200, publicState());
    if (request.method !== "POST" || url.pathname !== "/v1/chat/completions")
      return json(response, 404, { error: "Not found" });

    const input = await body(request);
    if (input.stream !== true)
      return json(response, 200, {
        choices: [{ message: { content: "Stream recovery test" } }],
      });

    const record = {
      id: state.answerRequests.length + 1,
      mode: state.nextMode,
      aborted: false,
      completed: false,
    };
    state.answerRequests.push(record);
    const markAborted = () => {
      if (!record.completed) record.aborted = true;
      heldResponses.delete(response);
    };
    request.once("aborted", markAborted);
    response.once("close", markAborted);
    response.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    response.flushHeaders();

    if (record.mode === "complete") {
      response.write(
        `data: ${JSON.stringify({ choices: [{ delta: { content: "E2E_DURABLE_ANSWER" } }] })}\n\n`,
      );
      response.write("data: [DONE]\n\n");
      record.completed = true;
      response.end();
      return;
    }
    heldResponses.add(response);
    if (record.mode === "partial")
      response.write(
        `data: ${JSON.stringify({ choices: [{ delta: { content: "E2E_PARTIAL_MARKER" } }] })}\n\n`,
      );
  });
}

async function prepareDatabase() {
  const containerName = `sjtu-stream-recovery-${randomUUID()}`;
  const password = randomUUID();
  const run = (args, options = {}) => {
    const result = spawnSync("docker", args, { encoding: "utf8", ...options });
    if (result.status !== 0) throw new Error(result.stderr.trim() || `docker ${args[0]} failed`);
    return result.stdout.trim();
  };

  run([
    "run",
    "--detach",
    "--rm",
    "--name",
    containerName,
    "--env",
    `POSTGRES_PASSWORD=${password}`,
    "--env",
    "POSTGRES_DB=sjtu_stream_recovery",
    "--publish",
    "127.0.0.1::5432",
    "postgres:18-alpine",
  ]);
  try {
    let consecutiveReadyChecks = 0;
    for (let attempt = 0; attempt < 60 && consecutiveReadyChecks < 2; attempt += 1) {
      const result = spawnSync(
        "docker",
        ["exec", containerName, "pg_isready", "-U", "postgres", "-d", "sjtu_stream_recovery"],
        { stdio: "ignore" },
      );
      consecutiveReadyChecks = result.status === 0 ? consecutiveReadyChecks + 1 : 0;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (consecutiveReadyChecks < 2)
      throw new Error("Stream recovery PostgreSQL did not become ready");

    const mapping = run(["port", containerName, "5432/tcp"]);
    const port = mapping.slice(mapping.lastIndexOf(":") + 1);
    const databaseUrl = `postgresql://postgres:${password}@127.0.0.1:${port}/sjtu_stream_recovery`;
    const migration = spawnSync(process.execPath, [".output/migrate-database.mjs"], {
      cwd: appDirectory,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: "inherit",
    });
    if (migration.status !== 0) throw new Error("Stream recovery database migration failed");
    return {
      databaseUrl,
      cleanup: () => spawnSync("docker", ["rm", "--force", containerName], { stdio: "ignore" }),
    };
  } catch (error) {
    spawnSync("docker", ["rm", "--force", containerName], { stdio: "ignore" });
    throw error;
  }
}

function collectLogs(stream, target) {
  let buffer = "";
  stream.on("data", (chunk) => {
    process.stdout.write(chunk);
    buffer += chunk.toString("utf8");
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      try {
        const record = JSON.parse(line);
        if (record && typeof record === "object" && typeof record.event === "string") {
          target.push(record);
          if (target.length > 500) target.shift();
        }
      } catch {
        // Non-JSON startup output is forwarded but is not part of log assertions.
      }
      newline = buffer.indexOf("\n");
    }
  });
}

async function main() {
  const database = await prepareDatabase();
  const weKnoraServer = createWeKnoraServer();
  const openAiServer = createOpenAiServer();
  await Promise.all([listen(weKnoraServer, weKnoraPort), listen(openAiServer, openAiPort)]);

  const application = spawn(process.execPath, [".output/server/index.mjs"], {
    cwd: appDirectory,
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(appPort),
      DATABASE_URL: database.databaseUrl,
      APP_PUBLIC_ORIGIN: `http://127.0.0.1:${appPort}`,
      APP_SESSION_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
      WEKNORA_BASE_URL: `http://127.0.0.1:${weKnoraPort}`,
      OPENAI_BASE_URL: `http://127.0.0.1:${openAiPort}/v1`,
      OPENAI_API_KEY: "e2e-openai-key",
      OPENAI_MODEL: "e2e-model",
      OPENAI_GENERATION_TIMEOUT_MS: "30000",
      OPENAI_GENERATION_IDLE_TIMEOUT_MS: "30000",
      OPENAI_TITLE_TIMEOUT_MS: "5000",
      LOG_LEVEL: "info",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  collectLogs(application.stdout, state.logs);
  application.stderr.pipe(process.stderr);

  let stopping = false;
  const shutdown = async (code) => {
    if (stopping) return;
    stopping = true;
    for (const response of heldResponses) response.destroy();
    heldResponses.clear();
    if (!application.killed) application.kill("SIGTERM");
    database.cleanup();
    await Promise.allSettled([close(weKnoraServer), close(openAiServer)]);
    process.exit(code);
  };
  process.once("SIGINT", () => void shutdown(0));
  process.once("SIGTERM", () => void shutdown(0));
  application.once("exit", (code) => {
    if (!stopping) void shutdown(code ?? 1);
  });
}

await main();
