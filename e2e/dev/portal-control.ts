import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { json as consumeJson } from "node:stream/consumers";
import { z } from "zod";
import { json } from "../fakes/support.ts";
import type { createPortalFrontend } from "./portal-frontend.ts";
import {
  PORTAL_COMMANDS,
  type PortalAction,
  type PortalActionExecutionResult,
  type PortalJob,
  type PortalWorldState,
} from "./portal-protocol.ts";

/** Loopback control dependencies; execute is the sole browser-action boundary. */
export interface PortalControlOptions {
  port: number;
  page: string | { portalOrigin: string; root?: string };
  state: () => PortalWorldState;
  execute: (
    action: PortalAction,
    output: (text: string) => void,
    signal: AbortSignal,
  ) => Promise<PortalActionExecutionResult>;
}

type PortalFrontend = Awaited<ReturnType<typeof createPortalFrontend>>;
const portalActionRequestSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("command"), command: z.enum(PORTAL_COMMANDS) }),
  z.strictObject({
    type: z.literal("reset"),
    mode: z.enum(["interactive", "gallery"]),
    confirm: z.literal(true),
  }),
  z.strictObject({ type: z.literal("login"), role: z.enum(["teacher", "admin"]) }),
  z.strictObject({ type: z.literal("fail-next-provision") }),
  z.strictObject({
    type: z.literal("drop-student"),
    courseId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  }),
]);

function createPortalJobRunner(options: PortalControlOptions, signal: AbortSignal) {
  let job: PortalJob | null = null;
  let inFlight: Promise<void> = Promise.resolve();
  // A failed reset may leave the database and fakes divergent; only another reset may proceed.
  let resetFailed = false;

  return {
    currentJob: () => job,
    isRunning: () => job?.status === "running",
    isUnavailable: (state: PortalWorldState) => resetFailed || state.ready === false,
    waitForSettled: () => inFlight,
    start(action: PortalAction): PortalJob {
      const started: PortalJob = { id: randomUUID(), action, status: "running", output: "" };
      job = started;
      inFlight = Promise.resolve()
        .then(() =>
          options.execute(
            action,
            (text) => {
              started.output = `${started.output}${text}`.slice(-32_768);
            },
            signal,
          ),
        )
        .then(
          (result) => {
            if (result) started.result = result;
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
      return started;
    },
  };
}

interface PortalRequestContext {
  options: PortalControlOptions;
  cookie: string;
  jobs: ReturnType<typeof createPortalJobRunner>;
  origin: string;
  frontend?: PortalFrontend;
  closing: boolean;
}

async function handlePortalRequest(
  context: PortalRequestContext,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const origin = context.origin;
  if (request.headers.host !== new URL(origin).host) {
    json(response, 403, { error: "Invalid sandbox Host" });
    return;
  }
  const url = new URL(request.url ?? "/", origin);
  if (context.closing) {
    json(response, 409, { error: "开发服务正在关闭，请重新启动后再操作。" });
    return;
  }
  if (request.method === "GET" && url.pathname === "/") {
    const frontend = context.frontend;
    const page = frontend ? await frontend.page() : context.options.page;
    if (typeof page !== "string") {
      json(response, 503, { error: "控制台还在启动，请稍后刷新。" });
      return;
    }
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Set-Cookie": `${context.cookie}; HttpOnly; SameSite=Strict; Path=/`,
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
    });
    response.end(page);
    return;
  }
  if (!request.headers.cookie?.split(/;\s*/u).includes(context.cookie)) {
    json(response, 403, { error: "控制台连接已失效，请刷新页面后重试。" });
    return;
  }
  const frontend = context.frontend;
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
  // Reads require the session cookie; mutations also require a same-origin Origin header.
  if (request.method === "GET" && url.pathname === "/api/state") {
    const state = context.options.state();
    json(response, 200, {
      ...state,
      ready: !context.jobs.isUnavailable(state),
      job: context.jobs.currentJob(),
    });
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

  // Recheck mutable state after reading the body: requests may arrive together.
  const action = parsePortalAction(await readActionBody(request));
  if (context.closing || context.jobs.isRunning()) {
    json(response, 409, { error: "还有操作未结束，请稍后再试。" });
    return;
  }
  const state = context.options.state();
  if (context.jobs.isUnavailable(state) && action.type !== "reset") {
    json(response, 409, { error: "测试数据暂时无法使用，请先重置测试数据。" });
    return;
  }
  if (
    state.mode === "gallery" &&
    (action.type === "command" ||
      action.type === "fail-next-provision" ||
      action.type === "drop-student")
  ) {
    json(response, 409, { error: "状态示例只供查看。要运行任务，请先重置为操作测试数据。" });
    return;
  }
  const started = context.jobs.start(action);
  json(response, 202, { jobId: started.id });
}

/** Strictly validate browser input and strip reset confirmation before execution. */
export function parsePortalAction(body: unknown): PortalAction {
  const result = portalActionRequestSchema.safeParse(body);
  if (!result.success) throw new Error("Unsupported sandbox action or missing confirmation");
  const action = result.data;
  return action.type === "reset" ? { type: action.type, mode: action.mode } : action;
}

async function readActionBody(request: IncomingMessage): Promise<unknown> {
  if (request.headers["content-type"] !== "application/json") {
    throw new Error("Expected application/json");
  }
  return consumeJson(request) as Promise<unknown>;
}

/** Standalone local control plane, never imported by either production application. */
export async function startPortalControl(options: PortalControlOptions) {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Portal sandbox control must not run in production");
  }
  const token = randomBytes(32).toString("hex");
  const cookie = `portal_sandbox_session=${token}`;
  let shutdown: Promise<void> | undefined;
  const controller = new AbortController();
  const jobs = createPortalJobRunner(options, controller.signal);
  const context: PortalRequestContext = {
    options,
    cookie,
    jobs,
    origin: "",
    closing: false,
  };
  const server = createServer((request, response) => {
    void handlePortalRequest(context, request, response).catch((error: unknown) => {
      if (!response.writableEnded)
        json(response, 400, {
          error: error instanceof Error ? error.message : String(error),
        });
    });
  });
  server.requestTimeout = 10_000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", () => {
      server.off("error", reject);
      const address = server.address();
      if (!address || typeof address === "string") return reject(new Error("Sandbox did not bind"));
      context.origin = `http://127.0.0.1:${address.port}`;
      resolve();
    });
  });
  if (typeof options.page !== "string") {
    try {
      const { createPortalFrontend } = await import("./portal-frontend.ts");
      context.frontend = await createPortalFrontend(options.page);
    } catch (error) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      throw error;
    }
  }
  return {
    origin: context.origin,
    close() {
      shutdown ??= (async () => {
        context.closing = true;
        controller.abort();
        // Stop accepting connections now; keep fakes alive until the action settles.
        const closed = new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        );
        server.closeIdleConnections();
        try {
          await jobs.waitForSettled();
        } finally {
          try {
            await context.frontend?.close();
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
