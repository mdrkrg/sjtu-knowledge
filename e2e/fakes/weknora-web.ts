import { createHash, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { json } from "./support.ts";
import type { FakeWeknoraState } from "./weknora.ts";

export const WEB_FAKE_ACCOUNTS = [
  { username: "开发教师", email: "teacher@dev.invalid", role: "owner" },
  { username: "开发学生", email: "student@dev.invalid", role: "viewer" },
] as const;
export const WEB_FAKE_PASSWORD = "fake-password";

interface DocumentFixture {
  id: string;
  kbId: string;
  name: string;
  markdown: string;
  attempt: number;
  enabled: boolean;
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const sample = `# 本地开发示例

这里是确定性的开发资料，不依赖真实 WeKnora 或模型服务。

## 调试流程

使用测试账号登录，选择资料后发送问题，检查流式回答、引用和文档高亮。

## Markdown

- 支持 **粗体**、列表和代码。
- 上传 Markdown 或 TXT 文件可以测试文件生命周期。
`;

/** Small, explicit Web API surface. Unsupported endpoints still return 404. */
export function createWebWeknora(state: FakeWeknoraState) {
  const documents = new Map<string, DocumentFixture>();
  function seed() {
    documents.clear();
    const course = state.createTenant("本地课程资料");
    const personal = state.createTenant("本地个人资料");
    for (const account of WEB_FAKE_ACCOUNTS) {
      const user = state.createUser(account.username, account.email);
      for (const tenant of account.role === "owner" ? [course, personal] : [course]) {
        state.members.get(tenant.id)?.set(user.id, {
          userId: user.id,
          email: user.email,
          role: account.role,
        });
      }
    }
    for (const tenant of [course, personal]) {
      const kbId = `dev-kb-${tenant.id}`;
      state.knowledgeBases.set(kbId, { id: kbId, tenantId: tenant.id, name: "示例知识库" });
      const id = `dev-document-${tenant.id}`;
      documents.set(id, {
        id,
        kbId,
        name: "本地开发示例.md",
        markdown: sample,
        attempt: 1,
        enabled: true,
      });
    }
  }
  seed();

  const knowledge = (doc: DocumentFixture) => ({
    id: doc.id,
    tenant_id: state.knowledgeBases.get(doc.kbId)?.tenantId,
    knowledge_base_id: doc.kbId,
    current_attempt: doc.attempt,
    type: "file",
    title: doc.name,
    file_name: doc.name,
    file_type: doc.name.endsWith(".txt") ? "txt" : "md",
    file_size: Buffer.byteLength(doc.markdown),
    file_path: `local://dev/${doc.id}`,
    parse_status: "completed",
    enable_status: doc.enabled ? "enabled" : "disabled",
    error_message: "",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    processed_at: "2026-01-01T00:00:00Z",
  });
  const base = (kb: NonNullable<ReturnType<typeof state.knowledgeBases.get>>) => ({
    id: kb.id,
    tenant_id: kb.tenantId,
    name: kb.name,
    description: kb.description ?? "本地 fake 数据，不用于生产",
    type: "document",
    summary_model_id: "dev-echo",
    is_pinned: kb.isPinned ?? false,
    knowledge_count: [...documents.values()].filter((doc) => doc.kbId === kb.id).length,
  });

  async function handle(
    request: IncomingMessage,
    response: ServerResponse,
    body: unknown,
    url: URL,
  ): Promise<boolean> {
    const path = url.pathname;
    const method = request.method;
    const input = (body ?? {}) as Record<string, unknown>;
    const send = (data: unknown, status = 200) => json(response, status, { success: true, data });
    const fail = (status: number, message: string) =>
      json(response, status, { success: false, error: { code: status, message } });

    if (path === "/api/v1/auth/login" && method === "POST") {
      const user = [...state.users.values()].find((user) => user.email === input.email);
      const tenantId = user ? state.defaultTenantId(user) : null;
      if (!user || !tenantId || input.password !== WEB_FAKE_PASSWORD) {
        json(response, 401, { success: false, error: "Invalid credentials" });
      } else {
        const tokens = state.issueTokens(user.id, tenantId);
        json(response, 200, {
          success: true,
          user: state.authUser(user),
          active_tenant: state.workspaceInfo(tenantId),
          memberships: state.membershipsOf(user.id),
          token: tokens.access,
          refresh_token: tokens.refresh,
        });
      }
      return true;
    }
    if (
      !/^\/api\/v1\/(?:knowledge-bases|knowledge|knowledge-retrieve|chunks|me\/invitations)(?:\/|$)/u.test(
        path,
      )
    )
      return false;
    const token = request.headers.authorization?.replace(/^Bearer /u, "");
    const issued = token ? state.accessTokens.get(token) : undefined;
    if (!issued) {
      fail(401, "unauthorized");
      return true;
    }
    if (path === "/api/v1/me/invitations/pending-count" && method === "GET") {
      send({ pending_count: 0 });
      return true;
    }
    if (path === "/api/v1/me/invitations" && method === "GET") {
      send({ invitations: [], total: 0 });
      return true;
    }
    const tenantId = Number(request.headers["x-tenant-id"]);
    const member = state.members.get(tenantId)?.get(issued.userId);
    if (!member || tenantId !== issued.tenantId) {
      fail(403, "workspace membership required");
      return true;
    }
    if (method !== "GET" && member.role === "viewer") {
      // Retrieval is read-only even though its API uses POST.
      if (path !== "/api/v1/knowledge-retrieve") {
        fail(403, "write access required");
        return true;
      }
    }
    const parts = path.slice("/api/v1/".length).split("/").map(decodeURIComponent);
    const visibleBases = [...state.knowledgeBases.values()].filter(
      (kb) => kb.tenantId === tenantId,
    );
    const visibleDocs = [...documents.values()].filter((doc) =>
      visibleBases.some((kb) => kb.id === doc.kbId),
    );
    if (parts[0] === "knowledge-bases") {
      if (parts.length === 1) {
        if (method === "GET") send(visibleBases.map(base));
        else if (method === "POST" && typeof input.name === "string") {
          const kb = { id: `dev-kb-${randomUUID()}`, tenantId, name: input.name };
          state.knowledgeBases.set(kb.id, kb);
          send(base(kb));
        } else return false;
        return true;
      }
      const kb = visibleBases.find((kb) => kb.id === parts[1]);
      if (!kb) {
        fail(404, "knowledge base not found");
        return true;
      }
      if (parts.length === 2) {
        if (method === "GET") send(base(kb));
        else if (method === "PUT") {
          if (typeof input.name === "string") kb.name = input.name;
          if (typeof input.description === "string") kb.description = input.description;
          send(base(kb));
        } else if (method === "DELETE" && member.role === "owner") {
          for (const doc of visibleDocs) if (doc.kbId === kb.id) documents.delete(doc.id);
          state.knowledgeBases.delete(kb.id);
          send(null);
        } else {
          fail(403, "owner required");
        }
        return true;
      }
      if (parts[2] === "pin" && method === "PUT") {
        kb.isPinned = !kb.isPinned;
        send(base(kb));
        return true;
      }
      if (parts[2] === "knowledge" && parts.length === 3 && method === "GET") {
        const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
        const size = Math.min(100, Math.max(1, Number(url.searchParams.get("page_size")) || 100));
        const all = visibleDocs.filter((doc) => doc.kbId === kb.id);
        json(response, 200, {
          success: true,
          data: all.slice((page - 1) * size, page * size).map(knowledge),
          total: all.length,
          page,
          page_size: size,
        });
        return true;
      }
      if (parts[2] === "knowledge" && parts[3] === "file" && method === "POST") {
        const file = body instanceof FormData ? body.get("file") : null;
        if (!(file instanceof File) || !/\.(md|txt)$/iu.test(file.name)) {
          fail(415, "Local fake only supports Markdown and TXT files");
        } else if (file.size > 5 * 1024 * 1024) {
          fail(413, "Local fake upload limit is 5 MiB");
        } else {
          const doc: DocumentFixture = {
            id: `dev-document-${randomUUID()}`,
            kbId: kb.id,
            name: file.name,
            markdown: (await file.text()) || "（空文件）",
            attempt: 1,
            enabled: true,
          };
          documents.set(doc.id, doc);
          send(knowledge(doc));
        }
        return true;
      }
      return false;
    }
    if (path === "/api/v1/knowledge-retrieve" && method === "POST") {
      const kbIds = Array.isArray(input.knowledge_base_ids) ? input.knowledge_base_ids : [];
      const docIds = Array.isArray(input.knowledge_ids) ? input.knowledge_ids : [];
      const selected = visibleDocs.filter(
        (doc) =>
          doc.enabled &&
          (!input.knowledge_base_id || doc.kbId === input.knowledge_base_id) &&
          (!kbIds.length || kbIds.includes(doc.kbId)) &&
          (!docIds.length || docIds.includes(doc.id)),
      );
      send({
        rewrite_query: input.query,
        intent: "kb_search",
        results: selected.map((doc) => {
          const runeLength = Array.from(doc.markdown).length;
          return {
            id: `chunk-${doc.id}`,
            knowledge_id: doc.id,
            knowledge_base_id: doc.kbId,
            knowledge_title: doc.name,
            knowledge_filename: doc.name,
            content: doc.markdown,
            chunk_index: 0,
            start_at: 0,
            end_at: runeLength,
            score: 1,
            match_type: "direct_load",
            chunk_type: "text",
            parse_attempt: doc.attempt,
            artifact_sha256: sha256(doc.markdown),
            artifact_available: true,
            citations: [
              {
                text: doc.markdown,
                chunk_id: `chunk-${doc.id}`,
                knowledge_id: doc.id,
                knowledge_base_id: doc.kbId,
                start_at: 0,
                end_at: runeLength,
                content_revision: doc.attempt,
                chunk_type: "text",
                locatable: runeLength > 0,
              },
            ],
          };
        }),
      });
      return true;
    }
    if (parts[0] === "knowledge") {
      const doc = visibleDocs.find((doc) => doc.id === parts[1]);
      if (!doc) {
        fail(404, "knowledge not found");
        return true;
      }
      if (parts.length === 2) {
        if (method === "GET") send(knowledge(doc));
        else if (method === "DELETE") {
          documents.delete(doc.id);
          send(null);
        } else if (method === "PUT") {
          if (typeof input.title === "string") doc.name = input.title;
          if (typeof input.enable_status === "string")
            doc.enabled = input.enable_status === "enabled";
          send(null);
        } else return false;
        return true;
      }
      if (parts[2] === "reparse" && method === "POST") {
        doc.attempt += 1;
        send(knowledge(doc));
        return true;
      }
      if (parts[2] === "download" && method === "GET") {
        response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
        response.end(doc.markdown);
        return true;
      }
      if (parts[2] === "artifact" && method === "GET") {
        const type = url.searchParams.get("type");
        const attempt = url.searchParams.get("attempt");
        if (
          (type !== "markdown" && type !== "image_manifest") ||
          (attempt && Number(attempt) !== doc.attempt)
        ) {
          fail(404, "artifact not found");
        } else {
          const content = type === "markdown" ? doc.markdown : "{}";
          send({
            knowledge_id: doc.id,
            parse_attempt: doc.attempt,
            engine: "dev-fake",
            artifact_type: type,
            format: type === "markdown" ? "markdown" : "json",
            sha256: sha256(content),
            size: Buffer.byteLength(content),
            content,
          });
        }
        return true;
      }
      if (parts[2] === "spans" && method === "GET") {
        send({
          knowledge_id: doc.id,
          current_attempt: doc.attempt,
          current_stage: "completed",
          parse_status: "completed",
          trace: {
            knowledge_id: doc.id,
            attempt: doc.attempt,
            span_id: doc.id,
            name: "本地 fake 解析",
            kind: "root",
            status: "done",
            children: [],
          },
        });
        return true;
      }
      return false;
    }
    if (parts[0] === "chunks" && parts[1] === "by-id" && method === "GET") {
      const doc = visibleDocs.find((doc) => `chunk-${doc.id}` === parts[2]);
      if (!doc) fail(404, "chunk not found");
      else
        send({
          id: parts[2],
          knowledge_id: doc.id,
          knowledge_base_id: doc.kbId,
          tenant_id: tenantId,
          content: doc.markdown,
          start_at: 0,
          end_at: Array.from(doc.markdown).length,
          chunk_type: "text",
        });
      return true;
    }
    return false;
  }
  return { handle, seed };
}
