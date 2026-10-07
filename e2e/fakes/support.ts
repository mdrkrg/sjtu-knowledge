import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

export interface RecordedRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: unknown;
}

const RECORDED_HEADERS = ["authorization", "x-api-key", "x-tenant-id", "content-type"] as const;

/** Cloneable request history with an optional maximum length. */
export class RequestRecorder {
  private readonly entries: RecordedRequest[] = [];
  private readonly limit: number;

  constructor(limit = Number.POSITIVE_INFINITY) {
    this.limit = limit;
  }

  record(request: IncomingMessage, body: unknown): void {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const headers: Record<string, string> = {};
    for (const name of RECORDED_HEADERS) {
      const value = request.headers[name];
      if (typeof value === "string") headers[name] = value;
    }
    const query: Record<string, string> = {};
    for (const [key, value] of url.searchParams) query[key] = value;
    this.entries.push({
      method: request.method ?? "GET",
      path: url.pathname,
      query,
      headers,
      // FormData/File cannot be structured-cloned; record upload metadata, not file bytes.
      body:
        body instanceof FormData
          ? Object.fromEntries(
              [...body].map(([key, value]) => [
                key,
                typeof value === "string"
                  ? value
                  : { name: value.name, size: value.size, type: value.type },
              ]),
            )
          : body,
    });
    if (this.entries.length > this.limit) this.entries.splice(0, this.entries.length - this.limit);
  }

  list(): RecordedRequest[] {
    return structuredClone(this.entries);
  }

  clear(): void {
    this.entries.length = 0;
  }
}

export function json(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

export async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const buffer = Buffer.concat(chunks);
  const contentType = request.headers["content-type"] ?? "";
  if (contentType.includes("multipart/form-data")) {
    return new Response(new Uint8Array(buffer), {
      headers: { "Content-Type": contentType },
    }).formData();
  }
  const raw = buffer.toString("utf8");
  if (raw.length === 0) return null;
  if (contentType.includes("application/x-www-form-urlencoded")) {
    return Object.fromEntries(new URLSearchParams(raw));
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

export interface FakeServer {
  name: string;
  url: string;
  port: number;
  requests(): RecordedRequest[];
  clearRequests(): void;
  close(): Promise<void>;
}

export interface FakeServerOptions {
  name: string;
  port: number;
  /** Require this token for non-health `/__test` endpoints. */
  controlToken?: string;
  /** Maximum recorded upstream requests; defaults to unbounded. */
  requestLimit?: number;
  /** Respond to the request; anything left unanswered falls through to 404. */
  handle: (request: IncomingMessage, res: ServerResponse, body: unknown) => Promise<void>;
  /** Extra hook when tests POST /__test/reset (clear seeded state). */
  onReset?: () => void;
}

/**
 * Shared skeleton for the fake upstreams: request recording, health, and
 * test-control endpoints, plus a 404 for anything the fake does not model
 * (whitelist semantics: new upstream calls must be added explicitly).
 */
export async function startFakeServer(options: FakeServerOptions): Promise<FakeServer> {
  const recorder = new RequestRecorder(options.requestLimit);
  const server: Server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (
        options.controlToken &&
        url.pathname.startsWith("/__test") &&
        url.pathname !== "/__test/health" &&
        request.headers["x-fake-control-token"] !== options.controlToken
      ) {
        request.resume();
        json(response, 403, { error: "Sandbox fake controls require an internal token" });
        return;
      }
      const body = await readBody(request);
      // Test-control traffic is harness plumbing, not upstream evidence.
      if (!url.pathname.startsWith("/__test")) recorder.record(request, body);
      try {
        if (url.pathname === "/__test/health") {
          json(response, 200, { ok: true, fake: options.name });
          return;
        }
        if (url.pathname === "/__test/requests") {
          if (request.method === "DELETE") {
            recorder.clear();
            json(response, 200, { ok: true });
          } else {
            json(response, 200, recorder.list());
          }
          return;
        }
        if (url.pathname === "/__test/reset" && request.method === "POST") {
          options.onReset?.();
          recorder.clear();
          json(response, 200, { ok: true });
          return;
        }
        await options.handle(request, response, body);
        if (!response.writableEnded && !response.destroyed) {
          json(response, 404, {
            error: `${options.name} fake: unhandled ${request.method} ${url.pathname}`,
          });
        }
      } catch (error) {
        json(response, 500, { error: `${options.name} fake failed: ${String(error)}` });
      }
    })().catch((error: unknown) => {
      if (!response.writableEnded && !response.destroyed) {
        json(response, 400, { error: `${options.name} fake request failed: ${String(error)}` });
      }
    });
  });
  await listen(server, options.port);
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fake did not bind a TCP port");
  const port = address.port;
  let shutdown: Promise<void> | undefined;
  return {
    name: options.name,
    url: `http://127.0.0.1:${port}`,
    port,
    requests: () => recorder.list(),
    clearRequests: () => recorder.clear(),
    close() {
      shutdown ??= new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        // Teardown must not wait for unfinished request bodies on active sockets.
        server.closeAllConnections();
      });
      return shutdown;
    },
  };
}

function listen(server: Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
}
