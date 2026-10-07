import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { json } from "../fakes/support.ts";
import type { createPortalFrontend } from "./portal-frontend.ts";
import {
  PORTAL_COMMANDS,
  type PortalAction,
  type PortalCommand,
  type PortalJob,
  type PortalWorldState,
} from "./portal-protocol.ts";

export type { PortalAction, PortalMode } from "./portal-protocol.ts";

export interface PortalControlOptions {
  port: number;
  page: string | { portalOrigin: string; root?: string };
  state: () => PortalWorldState;
  execute: (
    action: PortalAction,
    output: (text: string) => void,
    signal: AbortSignal,
  ) => Promise<unknown>;
}

export function parsePortalAction(body: unknown): PortalAction {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("Expected a sandbox action");
  }
  const input = body as Record<string, unknown>;
  const keys: Record<string, string[]> = {
    command: ["type", "command", "dryRun", "confirm"],
    reset: ["type", "mode", "confirm"],
    login: ["type", "role"],
    "fail-next-provision": ["type"],
    "drop-student": ["type", "courseId"],
  };
  const allowed =
    typeof input.type === "string" && Object.hasOwn(keys, input.type)
      ? keys[input.type]
      : undefined;
  if (
    !allowed ||
    Object.keys(input).some((key) => !allowed.includes(key)) ||
    ("confirm" in input && typeof input.confirm !== "boolean")
  ) {
    throw new Error("Unsupported sandbox action fields");
  }
  if (
    input.type === "command" &&
    (PORTAL_COMMANDS as readonly unknown[]).includes(input.command) &&
    typeof input.dryRun === "boolean" &&
    (input.command !== "retention-cleanup" || input.dryRun || input.confirm === true)
  ) {
    return { type: "command", command: input.command as PortalCommand, dryRun: input.dryRun };
  }
  if (
    input.type === "reset" &&
    (input.mode === "gallery" || input.mode === "interactive") &&
    input.confirm === true
  ) {
    return { type: "reset", mode: input.mode };
  }
  if (input.type === "login" && (input.role === "teacher" || input.role === "admin")) {
    return { type: "login", role: input.role };
  }
  if (input.type === "fail-next-provision") return { type: "fail-next-provision" };
  if (
    input.type === "drop-student" &&
    typeof input.courseId === "number" &&
    Number.isSafeInteger(input.courseId) &&
    input.courseId > 0
  ) {
    return { type: "drop-student", courseId: input.courseId };
  }
  throw new Error("Unsupported sandbox action or missing confirmation");
}

async function actionBody(request: IncomingMessage): Promise<unknown> {
  if (request.headers["content-type"] !== "application/json") {
    throw new Error("Expected application/json");
  }
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes <= 4096) chunks.push(chunk as Buffer);
  }
  if (bytes > 4096) throw new Error("Sandbox action too large");
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

/** Standalone local control plane, never imported by either production application. */
export async function startPortalControl(options: PortalControlOptions) {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Portal sandbox control must not run in production");
  }
  const token = randomBytes(32).toString("hex");
  const cookie = `portal_sandbox_session=${token}`;
  let job: PortalJob | null = null;
  let inFlight: Promise<void> = Promise.resolve();
  let closing = false;
  let resetFailed = false;
  let shutdown: Promise<void> | undefined;
  const controller = new AbortController();
  let frontend: Awaited<ReturnType<typeof createPortalFrontend>> | undefined;
  let origin = "";
  const hasSession = (request: IncomingMessage) =>
    request.headers.cookie?.split(/;\s*/u).includes(cookie);
  const server = createServer((request, response) => {
    void (async () => {
      if (request.headers.host !== new URL(origin).host) {
        json(response, 403, { error: "Invalid sandbox Host" });
        return;
      }
      const url = new URL(request.url ?? "/", origin);
      if (closing) {
        json(response, 409, { error: "开发服务正在关闭，请重新启动后再操作。" });
        return;
      }
      if (request.method === "GET" && url.pathname === "/") {
        const page = frontend ? await frontend.page() : options.page;
        if (typeof page !== "string") {
          json(response, 503, { error: "控制台还在启动，请稍后刷新。" });
          return;
        }
        response.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "Set-Cookie": `${cookie}; HttpOnly; SameSite=Strict; Path=/`,
          "X-Frame-Options": "DENY",
          "Referrer-Policy": "no-referrer",
        });
        response.end(page);
        return;
      }
      if (!hasSession(request)) {
        json(response, 403, { error: "控制台连接已失效，请刷新页面后重试。" });
        return;
      }
      if (frontend && request.method === "GET" && !url.pathname.startsWith("/api/")) {
        if (request.headers.origin && request.headers.origin !== origin) {
          json(response, 403, { error: "Invalid sandbox Origin" });
          return;
        }
        frontend.middleware(request, response, () => {
          if (!response.writableEnded) json(response, 404, { error: "Unknown sandbox asset" });
        });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/state") {
        const state = options.state();
        json(response, 200, { ...state, ready: !resetFailed && state.ready !== false, job });
        return;
      }
      if (request.method !== "POST" || url.pathname !== "/api/actions") {
        json(response, 404, { error: "Unknown sandbox route" });
        return;
      }
      if (request.headers.origin !== origin) {
        json(response, 403, { error: "Invalid sandbox Origin" });
        return;
      }
      // Check again after reading the body: two requests may arrive together.
      const action = parsePortalAction(await actionBody(request));
      if (closing || job?.status === "running") {
        json(response, 409, { error: "还有操作未结束，请稍后再试。" });
        return;
      }
      if ((resetFailed || options.state().ready === false) && action.type !== "reset") {
        json(response, 409, { error: "测试数据暂时无法使用，请先重置测试数据。" });
        return;
      }
      if (
        options.state().mode === "gallery" &&
        (action.type === "command" ||
          action.type === "fail-next-provision" ||
          action.type === "drop-student")
      ) {
        json(response, 409, { error: "状态示例只供查看。要运行任务，请先重置为操作测试数据。" });
        return;
      }
      const started: PortalJob = { id: randomUUID(), action, status: "running", output: "" };
      job = started;
      inFlight = Promise.resolve()
        .then(() =>
          options.execute(
            action,
            (text) => {
              started.output = `${started.output}${text}`.slice(-32_768);
            },
            controller.signal,
          ),
        )
        .then(
          (result) => {
            started.result = result;
            started.status = "succeeded";
            if (action.type === "reset") resetFailed = false;
          },
          (error: unknown) => {
            started.output =
              `${started.output}\n${error instanceof Error ? error.message : String(error)}`.slice(
                -32_768,
              );
            started.status = "failed";
            if (action.type === "reset") resetFailed = true;
          },
        );
      json(response, 202, { jobId: started.id });
    })().catch((error: unknown) => {
      if (!response.writableEnded)
        json(response, 400, {
          error: error instanceof Error ? error.message : String(error),
        });
    });
  });
  server.on("upgrade", (request, socket, head) => {
    try {
      if (
        closing ||
        !frontend ||
        request.headers.host !== new URL(origin).host ||
        request.headers.origin !== origin ||
        !hasSession(request) ||
        new URL(request.url ?? "/", origin).pathname !== "/__portal_ui_hmr"
      ) {
        socket.destroy();
        return;
      }
      frontend.upgrade(request, socket, head);
    } catch {
      // Upgraded sockets are excluded from server.closeAllConnections().
      // Never leave malformed requests unowned or invoke global error handlers.
      socket.destroy();
    }
  });
  server.requestTimeout = 10_000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", () => {
      server.off("error", reject);
      const address = server.address();
      if (!address || typeof address === "string") return reject(new Error("Sandbox did not bind"));
      origin = `http://127.0.0.1:${address.port}`;
      resolve();
    });
  });
  if (typeof options.page !== "string") {
    try {
      const { createPortalFrontend } = await import("./portal-frontend.ts");
      frontend = await createPortalFrontend({ origin, ...options.page });
    } catch (error) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      throw error;
    }
  }
  return {
    origin,
    close() {
      shutdown ??= (async () => {
        closing = true;
        controller.abort();
        // Stop accepting connections now; keep fakes alive until the action settles.
        const closed = new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        );
        server.closeIdleConnections();
        try {
          await inFlight;
        } finally {
          try {
            await frontend?.close();
          } finally {
            server.closeAllConnections();
            await closed;
          }
        }
      })();
      return shutdown;
    },
  };
}
