import { createServer, type Server } from "node:http";

/** What GET /healthz answers: status code, body, and its content type. */
export interface HealthReply {
  statusCode: number;
  body: string;
  contentType?: string;
}

/** How a health endpoint builds its reply; the default is a plain "ok". */
export type HealthResponder = () => HealthReply;

function okReply(): HealthReply {
  return { statusCode: 200, body: "ok" };
}

/** Start the liveness endpoint; rejects when the port cannot be bound. */
export async function startHealthServer(
  port: number,
  respond: HealthResponder = okReply,
): Promise<Server> {
  const server = createServer((req, res) => {
    if (req.method === "GET" && req.url === "/healthz") {
      const reply = respond();
      res.writeHead(reply.statusCode, { "content-type": reply.contentType ?? "text/plain" });
      res.end(reply.body);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "0.0.0.0", () => {
      server.off("error", reject);
      resolve();
    });
  });
  return server;
}

/** Close a health endpoint, resolving once it stops accepting connections. */
export async function closeHealthServer(server: Server | null): Promise<void> {
  if (server === null) return;
  await new Promise<void>((done) => {
    server.close(() => done());
  });
}
