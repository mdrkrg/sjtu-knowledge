import { readdirSync, readFileSync, rmSync } from "node:fs";
import Database from "better-sqlite3";
import { TimeoutError } from "ky";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { KnowledgeBaseSummary } from "@/shared/contracts";
import { CardService } from "./cards/service";
import { type RetrievalTimeoutError, retrieve } from "./chat/retrieval";
import { ChatService } from "./chat/service";
import { closeDatabase, getDatabase } from "./db/client";
import {
  getDocument,
  getDocumentArtifact,
  resetDocumentArtifactCacheForTests,
} from "./documents/catalog";
import { SessionService } from "./sessions/service";
import { createRequestWeKnoraSession, createService } from "./weknora/client";

const sqliteIndexNames = (rows: unknown[]): string[] =>
  rows.flatMap((row) =>
    row && typeof row === "object" && "name" in row && typeof row.name === "string"
      ? [row.name]
      : [],
  );

let path = "";
afterEach(() => {
  closeDatabase();
  if (path) rmSync(path, { force: true });
  delete process.env.WEKNORA_BASE_URL;
  delete process.env.WEKNORA_EMAIL;
  delete process.env.WEKNORA_PASSWORD;
  delete process.env.WEKNORA_RETRIEVAL_TIMEOUT_MS;
  resetDocumentArtifactCacheForTests();
});
const useDatabase = (): void => {
  path = `/tmp/sjtu-${crypto.randomUUID()}.db`;
  process.env.DATABASE_PATH = path;
  const { sqlite } = getDatabase();
  sqlite.exec(`
    CREATE TABLE app_auth_sessions (
      id text primary key, token_hash text not null, user_id text not null,
      access_token_ciphertext text not null, refresh_token_ciphertext text not null,
      token_version integer not null default 1, created_at text not null,
      last_seen_at text not null, idle_expires_at text not null,
      absolute_expires_at text not null, refresh_lease_until text, revoked_at text
    );
    CREATE UNIQUE INDEX ux_app_auth_sessions_token_hash ON app_auth_sessions(token_hash);
    CREATE INDEX ix_app_auth_sessions_user_expiry ON app_auth_sessions(user_id, idle_expires_at);
    CREATE TABLE chat_sessions (
      id text primary key, workspace_id integer not null, user_id text not null,
      title text not null, workflow_id text not null,
      auto_title_pending integer not null default false,
      source_session_id text, source_message_id text,
      created_at text not null, updated_at text not null
    );
    CREATE INDEX ix_chat_sessions_owner_workspace_updated
      ON chat_sessions(user_id, workspace_id, updated_at, id);
    CREATE TABLE chat_messages (
      id text primary key, session_id text not null references chat_sessions(id) on delete cascade,
      sequence integer not null, turn_id text, role text not null,
      parts_json text not null, references_json text not null, citation_status text,
      citation_diagnostics_json text, created_at text not null
    );
    CREATE UNIQUE INDEX ux_chat_messages_session_sequence
      ON chat_messages(session_id, sequence);
    CREATE INDEX ix_chat_messages_session_sequence ON chat_messages(session_id, sequence);
    CREATE TABLE chat_retrieval_snapshots (
      assistant_message_id text not null references chat_messages(id) on delete cascade,
      rank integer not null, result_id text not null, knowledge_id text not null,
      score real not null, match_type text not null, sub_chunk_ids_json text not null,
      content text not null, unit_fingerprints_json text not null
    );
    CREATE UNIQUE INDEX ux_chat_retrieval_snapshots_message_rank
      ON chat_retrieval_snapshots(assistant_message_id, rank);
    CREATE TABLE chat_turns (
      id text primary key, session_id text not null references chat_sessions(id) on delete cascade,
      idempotency_key text not null, status text not null, user_message_id text not null,
      assistant_message_id text, error_code text, created_at text not null,
      updated_at text not null, heartbeat_at text not null
    );
    CREATE UNIQUE INDEX ux_chat_turns_session_idempotency
      ON chat_turns(session_id, idempotency_key);
    CREATE UNIQUE INDEX ux_chat_turns_user_message ON chat_turns(user_message_id);
    CREATE UNIQUE INDEX ux_chat_turns_assistant_message ON chat_turns(assistant_message_id);
    CREATE INDEX ix_chat_turns_session_updated ON chat_turns(session_id, updated_at);
    CREATE TABLE chat_session_bootstraps (
      workspace_id integer not null, user_id text not null,
      session_id text not null references chat_sessions(id) on delete cascade
    );
    CREATE UNIQUE INDEX ux_chat_session_bootstraps_scope
      ON chat_session_bootstraps(workspace_id, user_id);
    CREATE UNIQUE INDEX ux_chat_session_bootstraps_session
      ON chat_session_bootstraps(session_id);
    CREATE TABLE workspace_cards (
      id text primary key, workspace_id integer not null, user_id text not null,
      content text not null, position integer not null, source_session_id text,
      source_message_id text, created_at text not null, updated_at text not null
    );
    CREATE UNIQUE INDEX ux_workspace_cards_user_position
      ON workspace_cards(workspace_id, user_id, position);
  `);
};

const retrieveEnvelope = (results: unknown[] = []) => ({
  rewrite_query: "question",
  intent: "kb_search" as const,
  results,
});
const readyCatalog = (
  files: Array<{ id: string; knowledgeBaseId: string }>,
  knowledgeBases: KnowledgeBaseSummary[] = [
    ...new Set(files.map((file) => file.knowledgeBaseId)),
  ].map((id) => ({ id, name: id, summary_model_id: "model-1" })),
) => ({
  knowledgeBases,
  files: files.map((file) => ({
    ...file,
    parseStatus: "completed" as const,
    enableStatus: "enabled" as const,
  })),
});

describe("server domain", () => {
  it("requires a configured Weknora base URL for request-scoped sessions", () => {
    delete process.env.WEKNORA_BASE_URL;
    expect(() =>
      createRequestWeKnoraSession({
        tokenProvider: {
          getAccessToken: vi.fn(),
          getRefreshToken: vi.fn(),
          setTokens: vi.fn(),
          clear: vi.fn(),
        },
      }),
    ).toThrow("WEKNORA_BASE_URL must be configured");
  });
  it("enumerates file knowledge records in knowledge-base and page order", async () => {
    const knowledgeBases = vi.fn().mockResolvedValue([
      { id: "kb-a", name: "Alpha", tenant_id: 1, summary_model_id: "model-1" },
      { id: "kb-b", name: "Beta", tenant_id: 1 },
    ]);
    const list = vi
      .fn()
      .mockResolvedValueOnce({
        data: [
          {
            id: "file-a",
            tenant_id: 1,
            type: "file",
            title: "A",
            file_name: "a.pdf",
            file_type: "PDF",
            file_size: 1,
            knowledge_base_id: "kb-a",
            parse_status: "completed",
            enable_status: "enabled",
            file_path: "local://a",
          },
          { id: "url", type: "url" },
        ],
        total: 101,
        page: 1,
        pageSize: 100,
      })
      .mockResolvedValueOnce({
        data: [{ id: "file-a", tenant_id: 1, type: "file", title: "Duplicate" }],
        total: 101,
        page: 2,
        pageSize: 100,
      })
      .mockResolvedValueOnce({
        data: [
          {
            id: "file-b",
            tenant_id: 1,
            type: "file",
            title: "",
            file_name: "b.md",
            file_type: "Markdown",
            file_size: 2,
            knowledge_base_id: "kb-b",
            parse_status: "processing",
            enable_status: "disabled",
            file_path: "s3://b",
          },
        ],
        total: 1,
        page: 1,
        pageSize: 100,
      });
    list.mockResolvedValueOnce({
      data: [
        {
          id: "file-a",
          tenant_id: 1,
          type: "file",
          title: "A",
          file_name: "a.pdf",
          file_type: "PDF",
          file_size: 1,
          knowledge_base_id: "kb-a",
          parse_status: "completed",
          enable_status: "enabled",
          file_path: "local://a",
        },
        { id: "url", type: "url" },
      ],
      total: 101,
      page: 1,
      pageSize: 100,
    });
    list.mockResolvedValueOnce({
      data: [{ id: "file-a", tenant_id: 1, type: "file", title: "Duplicate" }],
      total: 101,
      page: 2,
      pageSize: 100,
    });
    list.mockResolvedValueOnce({
      data: [
        {
          id: "file-b",
          tenant_id: 1,
          type: "file",
          title: "",
          file_name: "b.md",
          file_type: "Markdown",
          file_size: 2,
          knowledge_base_id: "kb-b",
          parse_status: "processing",
          enable_status: "disabled",
          file_path: "s3://b",
        },
      ],
      total: 1,
      page: 1,
      pageSize: 100,
    });
    const service = createService(
      { knowledgeBases: { list: knowledgeBases }, knowledge: { list } } as never,
      1,
      async () => {
        throw new Error("unused");
      },
    );

    await expect(service.listKnowledgeCatalog()).resolves.toEqual({
      knowledgeBases: [
        { id: "kb-a", name: "Alpha", tenant_id: 1, summary_model_id: "model-1" },
        { id: "kb-b", name: "Beta", tenant_id: 1 },
      ],
      files: [
        {
          id: "file-a",
          name: "A",
          fileType: "PDF",
          sizeBytes: 1,
          knowledgeBaseId: "kb-a",
          parseStatus: "completed",
          enableStatus: "enabled",
          filePath: "local://a",
        },
        {
          id: "file-b",
          name: "b.md",
          fileType: "Markdown",
          sizeBytes: 2,
          knowledgeBaseId: "kb-b",
          parseStatus: "processing",
          enableStatus: "disabled",
          filePath: "s3://b",
        },
      ],
    });
    await expect(service.listKnowledgeFiles()).resolves.toEqual([
      {
        id: "file-a",
        name: "A",
        fileType: "PDF",
        sizeBytes: 1,
        knowledgeBaseId: "kb-a",
        parseStatus: "completed",
        enableStatus: "enabled",
        filePath: "local://a",
      },
      {
        id: "file-b",
        name: "b.md",
        fileType: "Markdown",
        sizeBytes: 2,
        knowledgeBaseId: "kb-b",
        parseStatus: "processing",
        enableStatus: "disabled",
        filePath: "s3://b",
      },
    ]);
    expect(knowledgeBases).toHaveBeenCalledTimes(2);
    expect(list).toHaveBeenNthCalledWith(1, "kb-a", { page: 1, pageSize: 100 });
    expect(list).toHaveBeenNthCalledWith(2, "kb-a", { page: 2, pageSize: 100 });
    expect(list).toHaveBeenNthCalledWith(3, "kb-b", { page: 1, pageSize: 100 });
    expect(list).toHaveBeenNthCalledWith(4, "kb-a", { page: 1, pageSize: 100 });
    expect(list).toHaveBeenNthCalledWith(5, "kb-a", { page: 2, pageSize: 100 });
    expect(list).toHaveBeenNthCalledWith(6, "kb-b", { page: 1, pageSize: 100 });
  });
  it("returns no files for an empty knowledge-base catalog", async () => {
    const knowledgeBases = vi.fn().mockResolvedValue([]);
    const list = vi.fn();
    const service = createService(
      { knowledgeBases: { list: knowledgeBases }, knowledge: { list } } as never,
      1,
      async () => {
        throw new Error("unused");
      },
    );

    await expect(service.listKnowledgeFiles()).resolves.toEqual([]);
    await expect(service.listKnowledgeCatalog()).resolves.toEqual({
      knowledgeBases: [],
      files: [],
    });
    expect(list).not.toHaveBeenCalled();
  });
  it("rejects knowledge pagination that makes no progress", async () => {
    const list = vi.fn().mockResolvedValue({ data: [], total: 101, page: 1, pageSize: 100 });
    const service = createService(
      {
        knowledgeBases: {
          list: vi.fn().mockResolvedValue([{ id: "kb", name: "Knowledge Base", tenant_id: 1 }]),
        },
        knowledge: { list },
      } as never,
      1,
      async () => {
        throw new Error("unused");
      },
    );

    await expect(service.listKnowledgeFiles()).rejects.toThrow(
      "Weknora knowledge pagination made no progress",
    );
  });
  it("builds ordered artifact sections and rewrites manifest-mapped images", async () => {
    const getArtifact = vi.fn((_: string, type: string) =>
      Promise.resolve(
        type === "markdown"
          ? {
              knowledge_id: "knowledge-1",
              content:
                'Lead-in\n![complete](local://tenant/exports/complete.png)\n![suffix](tenant/exports/suffix.png)\n![reference](images/reference.png "figure")\n![removed](https://example.test/image.png)\n# Repeated\nOne\n# Repeated\nTwo',
            }
          : {
              knowledge_id: "knowledge-1",
              content: JSON.stringify({
                "local://tenant/exports/complete.png": {
                  serving_url: "local://tenant/exports/complete.png",
                  original_refs: [],
                  mime_type: "image/png",
                  size: 1,
                },
                "tenant/exports/suffix.png": {
                  serving_url: "tenant/exports/suffix.png",
                  original_refs: [],
                  mime_type: "image/png",
                  size: 1,
                },
                "local://tenant/exports/reference.png": {
                  serving_url: "local://tenant/exports/reference.png",
                  original_refs: ["images/reference.png"],
                  mime_type: "image/jpeg",
                  size: 1,
                },
              }),
            },
      ),
    );
    const service = {
      workspaceId: 1,
      client: {
        knowledgeBases: { list: vi.fn().mockResolvedValue([{ id: "kb-1", tenant_id: 1 }]) },
        knowledge: {
          get: vi.fn().mockResolvedValue({
            id: "knowledge-1",
            title: "Document",
            file_name: "doc.md",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact,
        },
      },
    };
    await expect(getDocument("knowledge-1", service as never)).resolves.toEqual({
      id: "knowledge-1",
      name: "Document",
      parseAttempt: undefined,
      revision: expect.objectContaining({ mappingSchemaVersion: 2 }),
      sections: [
        {
          id: "knowledge-1-0",
          heading: "",
          level: 0,
          markdown:
            'Lead-in\n![complete](/api/documents/knowledge-1/images?file_path=local%3A%2F%2Ftenant%2Fexports%2Fcomplete.png&workspace_id=1)\n![suffix](/api/documents/knowledge-1/images?file_path=local%3A%2F%2Ftenant%2Fexports%2Fsuffix.png&workspace_id=1)\n![reference](/api/documents/knowledge-1/images?file_path=local%3A%2F%2Ftenant%2Fexports%2Freference.png&workspace_id=1 "figure")\n\n',
        },
        { id: "knowledge-1-1", heading: "Repeated", level: 1, markdown: "# Repeated\nOne\n" },
        { id: "knowledge-1-2", heading: "Repeated", level: 1, markdown: "# Repeated\nTwo" },
      ],
    });
    expect(getArtifact).toHaveBeenCalledWith("knowledge-1", "markdown");
    expect(getArtifact).toHaveBeenCalledWith("knowledge-1", "image_manifest");
  });
  it("removes invalid, unmapped, conflicting, and unusable manifest images", async () => {
    const getArtifact = vi.fn((_: string, type: string) =>
      Promise.resolve(
        type === "markdown"
          ? {
              knowledge_id: "knowledge-1",
              content:
                "Before\n![invalid](invalid.png)\n![unmapped](unmapped.png)\n![http](https://example.test/image.png)\n![invalid-serving](invalid-serving.png)\n![conflict](shared.png)\nAfter\n# Heading\nText",
            }
          : {
              knowledge_id: "knowledge-1",
              content: JSON.stringify({
                "local://tenant/exports/invalid.png": { mime_type: "text/plain", size: 1 },
                "local://tenant/exports/zero.png": { mime_type: "image/png", size: 0 },
                "https://example.test/image.png": { mime_type: "image/png", size: 1 },
                "local://tenant/exports/one.png": {
                  original_refs: ["shared.png"],
                  mime_type: "image/png",
                  size: 1,
                },
                "local://tenant/exports/two.png": {
                  original_refs: ["shared.png"],
                  mime_type: "image/png",
                  size: 1,
                },
                "local://tenant/exports/invalid-serving.png": {
                  serving_url: "https://example.test/image.png",
                  original_refs: ["invalid-serving.png"],
                  mime_type: "image/png",
                  size: 1,
                },
              }),
            },
      ),
    );
    const service = {
      workspaceId: 1,
      client: {
        knowledgeBases: { list: vi.fn().mockResolvedValue([{ id: "kb-1", tenant_id: 1 }]) },
        knowledge: {
          get: vi.fn().mockResolvedValue({
            id: "knowledge-1",
            title: "Document",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact,
        },
      },
    };
    await expect(getDocument("knowledge-1", service as never)).resolves.toMatchObject({
      sections: [
        { markdown: "Before\n\n\n\n\n\nAfter\n" },
        { heading: "Heading", markdown: "# Heading\nText" },
      ],
    });
  });
  it("removes images when the manifest is invalid or belongs to another knowledge record", async () => {
    const get = vi.fn().mockResolvedValue({
      id: "knowledge-1",
      title: "Document",
      tenant_id: 1,
      knowledge_base_id: "kb-1",
    });
    for (const manifest of [
      { knowledge_id: "knowledge-1", content: "{" },
      { knowledge_id: "other", content: "{}" },
    ]) {
      const getArtifact = vi.fn((_: string, type: string) =>
        Promise.resolve(
          type === "markdown"
            ? {
                knowledge_id: "knowledge-1",
                content: "Text\n![image](local://tenant/exports/image.png)",
              }
            : manifest,
        ),
      );
      await expect(
        getDocument("knowledge-1", {
          workspaceId: 1,
          client: {
            knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: 1 }] },
            knowledge: { get, getArtifact },
          },
        } as never),
      ).resolves.toMatchObject({ sections: [{ markdown: "Text\n" }] });
    }
  });
  it("rejects missing, empty, and mismatched Markdown artifacts", async () => {
    const get = vi.fn().mockResolvedValue({
      id: "knowledge-1",
      title: "Document",
      tenant_id: 1,
      knowledge_base_id: "kb-1",
    });
    for (const artifact of [
      undefined,
      { knowledge_id: "other", content: "# text" },
      { knowledge_id: "knowledge-1", content: "" },
    ]) {
      const getArtifact = vi.fn((_: string, type: string) =>
        Promise.resolve(
          type === "markdown" ? artifact : { knowledge_id: "knowledge-1", content: "{}" },
        ),
      );
      await expect(
        getDocument("knowledge-1", {
          workspaceId: 1,
          client: {
            knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: 1 }] },
            knowledge: { get, getArtifact },
          },
        } as never),
      ).rejects.toThrow();
    }
  });
  it("reuses authorized artifact projections while reauthorizing every caller", async () => {
    const get = vi.fn().mockResolvedValue({
      id: "knowledge-1",
      title: "First title",
      tenant_id: 1,
      knowledge_base_id: "kb-1",
    });
    const getArtifact = vi.fn((_: string, type: string) =>
      Promise.resolve({
        knowledge_id: "knowledge-1",
        content: type === "markdown" ? "😀 Source evidence." : "{}",
      }),
    );
    const service = {
      workspaceId: 1,
      client: {
        knowledgeBases: { list: vi.fn().mockResolvedValue([{ id: "kb-1", tenant_id: 1 }]) },
        knowledge: { get, getArtifact },
      },
    };

    const [first, concurrent] = await Promise.all([
      getDocumentArtifact("knowledge-1", service as never),
      getDocumentArtifact("knowledge-1", service as never),
    ]);
    get.mockResolvedValueOnce({
      id: "knowledge-1",
      title: "Fresh title",
      tenant_id: 1,
      knowledge_base_id: "kb-1",
    });
    const cached = await getDocumentArtifact("knowledge-1", service as never);

    expect(getArtifact).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenCalledTimes(3);
    expect(first.sourceOffsetIndex.codeUnitRange(0, 1)).toEqual({ start: 0, end: 2 });
    expect(concurrent.markdown).toBe(cached.markdown);
    expect(cached.document.name).toBe("Fresh title");
  });
  it("refreshes the current artifact immediately when its parse attempt advances", async () => {
    let currentAttempt = 1;
    const get = vi.fn(async () => ({
      id: "knowledge-1",
      title: "Document",
      tenant_id: 1,
      knowledge_base_id: "kb-1",
      current_attempt: currentAttempt,
    }));
    const getArtifact = vi.fn((_: string, type: string, options?: { attempt?: number }) =>
      Promise.resolve({
        knowledge_id: "knowledge-1",
        parse_attempt: options?.attempt,
        content: type === "markdown" ? `Attempt ${options?.attempt}` : "{}",
      }),
    );
    const service = {
      workspaceId: 1,
      client: {
        knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: 1 }] },
        knowledge: { get, getArtifact },
      },
    };

    const previousCurrent = await getDocumentArtifact("knowledge-1", service as never);
    currentAttempt = 2;
    const current = await getDocumentArtifact("knowledge-1", service as never);
    const previous = await getDocumentArtifact("knowledge-1", service as never, undefined, 1);

    expect(previousCurrent.document.parseAttempt).toBe(1);
    expect(current.document.parseAttempt).toBe(2);
    expect(current.markdown).toBe("Attempt 2");
    expect(previous.document.parseAttempt).toBe(1);
    expect(getArtifact).toHaveBeenCalledTimes(4);
  });
  it("expires artifact projections after a non-sliding sixty-second TTL", async () => {
    vi.useFakeTimers();
    const getArtifact = vi.fn((_: string, type: string) =>
      Promise.resolve({
        knowledge_id: "knowledge-1",
        content: type === "markdown" ? "Text" : "{}",
      }),
    );
    const service = {
      workspaceId: 1,
      client: {
        knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: 1 }] },
        knowledge: {
          get: async () => ({
            id: "knowledge-1",
            title: "Document",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact,
        },
      },
    };

    await getDocumentArtifact("knowledge-1", service as never);
    await vi.advanceTimersByTimeAsync(59_999);
    await getDocumentArtifact("knowledge-1", service as never);
    await vi.advanceTimersByTimeAsync(1);
    await getDocumentArtifact("knowledge-1", service as never);

    expect(getArtifact).toHaveBeenCalledTimes(4);
    vi.useRealTimers();
  });
  it("isolates caller cancellation and retries rejected shared builds", async () => {
    let resolveMarkdown!: (value: { knowledge_id: string; content: string }) => void;
    const getArtifact = vi.fn((_: string, type: string) =>
      type === "markdown"
        ? new Promise<{ knowledge_id: string; content: string }>((resolve) => {
            resolveMarkdown = resolve;
          })
        : Promise.resolve({ knowledge_id: "knowledge-1", content: "{}" }),
    );
    const service = {
      workspaceId: 1,
      client: {
        knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: 1 }] },
        knowledge: {
          get: async () => ({
            id: "knowledge-1",
            title: "Document",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact,
        },
      },
    };
    const controller = new AbortController();
    const aborted = getDocumentArtifact("knowledge-1", service as never, controller.signal);
    const abortedAssertion = expect(aborted).rejects.toMatchObject({ name: "AbortError" });
    const survivor = getDocumentArtifact("knowledge-1", service as never);
    await vi.waitFor(() => expect(resolveMarkdown).toBeTypeOf("function"));
    controller.abort();
    resolveMarkdown({ knowledge_id: "knowledge-1", content: "Shared result" });

    await abortedAssertion;
    await expect(survivor).resolves.toMatchObject({ markdown: "Shared result" });
    expect(getArtifact).toHaveBeenCalledTimes(2);

    resetDocumentArtifactCacheForTests();
    getArtifact.mockImplementation((_: string, type: string) =>
      type === "markdown"
        ? Promise.reject(new Error("failed"))
        : Promise.resolve({ knowledge_id: "knowledge-1", content: "{}" }),
    );
    await expect(getDocumentArtifact("knowledge-1", service as never)).rejects.toThrow("failed");
    getArtifact.mockImplementation((_: string, type: string) =>
      Promise.resolve({
        knowledge_id: "knowledge-1",
        content: type === "markdown" ? "Retried" : "{}",
      }),
    );
    await expect(getDocumentArtifact("knowledge-1", service as never)).resolves.toMatchObject({
      markdown: "Retried",
    });
    expect(getArtifact).toHaveBeenCalledTimes(6);
  });
  it("uses workspace-scoped keys and evicts the least recently used completed entry", async () => {
    const getArtifact = vi.fn((id: string, type: string) =>
      Promise.resolve({ knowledge_id: id, content: type === "markdown" ? `# ${id}` : "{}" }),
    );
    const service = (workspaceId: number) => ({
      workspaceId,
      client: {
        knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: workspaceId }] },
        knowledge: {
          get: async (id: string) => ({
            id,
            title: id,
            tenant_id: workspaceId,
            knowledge_base_id: "kb-1",
          }),
          getArtifact,
        },
      },
    });
    await getDocumentArtifact("same", service(1) as never);
    await getDocumentArtifact("same", service(2) as never);
    expect(getArtifact).toHaveBeenCalledTimes(4);

    resetDocumentArtifactCacheForTests();
    getArtifact.mockClear();
    for (let index = 0; index < 32; index += 1)
      await getDocumentArtifact(`doc-${index}`, service(1) as never);
    await getDocumentArtifact("doc-0", service(1) as never);
    await getDocumentArtifact("doc-32", service(1) as never);
    await getDocumentArtifact("doc-1", service(1) as never);
    await getDocumentArtifact("doc-0", service(1) as never);
    expect(getArtifact).toHaveBeenCalledTimes(68);
  });
  it("enforces the deterministic byte budget and skips oversized admission", async () => {
    const getArtifact = vi.fn((_: string, type: string) =>
      Promise.resolve({
        knowledge_id: "knowledge-1",
        content: type === "markdown" ? "Text" : "{}",
      }),
    );
    const service = {
      workspaceId: 1,
      client: {
        knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: 1 }] },
        knowledge: {
          get: async () => ({
            id: "knowledge-1",
            title: "Document",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact,
        },
      },
    };
    resetDocumentArtifactCacheForTests(64 * 1024 * 1024 + 1);
    await getDocumentArtifact("knowledge-1", service as never);
    await getDocumentArtifact("knowledge-1", service as never);
    expect(getArtifact).toHaveBeenCalledTimes(4);

    resetDocumentArtifactCacheForTests(32 * 1024 * 1024 + 1);
    getArtifact.mockClear();
    await getDocumentArtifact("knowledge-1", service as never);
    await getDocumentArtifact("knowledge-2", {
      ...service,
      client: {
        ...service.client,
        knowledge: {
          ...service.client.knowledge,
          get: async () => ({
            id: "knowledge-2",
            title: "Document 2",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact: (id: string, type: string) =>
            Promise.resolve({ knowledge_id: id, content: type === "markdown" ? "Text 2" : "{}" }),
        },
      },
    } as never);
    await getDocumentArtifact("knowledge-1", service as never);
    expect(getArtifact).toHaveBeenCalledTimes(4);
  });
  it("uses every ready knowledge across bases sharing one model", async () => {
    const retrieveMock = vi.fn().mockResolvedValue(retrieveEnvelope());
    const listKnowledgeCatalog = vi.fn().mockResolvedValue(
      readyCatalog([
        { id: "knowledge-a", knowledgeBaseId: "kb-a" },
        { id: "knowledge-b", knowledgeBaseId: "kb-b" },
      ]),
    );

    await retrieve("question", {
      listKnowledgeCatalog,
      client: { search: { retrieve: retrieveMock } },
    } as never);

    expect(listKnowledgeCatalog).toHaveBeenCalledTimes(1);
    expect(retrieveMock).toHaveBeenCalledWith(
      {
        query: "question",
        knowledge_ids: ["knowledge-a", "knowledge-b"],
        chat_model_id: "model-1",
      },
      { timeout: 130_000 },
    );
  });
  it("deduplicates explicit scope while preserving request order", async () => {
    const retrieveMock = vi.fn().mockResolvedValue(retrieveEnvelope());
    const service = {
      listKnowledgeCatalog: vi.fn().mockResolvedValue(
        readyCatalog([
          { id: "knowledge-a", knowledgeBaseId: "kb-a" },
          { id: "knowledge-b", knowledgeBaseId: "kb-b" },
        ]),
      ),
      client: { search: { retrieve: retrieveMock } },
    };

    await retrieve("question", service as never, {
      knowledgeIds: ["knowledge-b", "knowledge-a", "knowledge-b"],
    });

    expect(retrieveMock).toHaveBeenCalledWith(
      {
        query: "question",
        knowledge_ids: ["knowledge-b", "knowledge-a"],
        chat_model_id: "model-1",
      },
      { timeout: 130_000 },
    );
  });
  it.each([
    { tagIds: ["tag-a"] },
    { knowledgeBaseIds: ["kb-a", "kb-b"], tagIds: ["tag-a"] },
  ])("rejects bare tag IDs without one explicit knowledge base", async (scope) => {
    const retrieveMock = vi.fn();
    await expect(
      retrieve(
        "question",
        {
          listKnowledgeCatalog: vi.fn(),
          client: { search: { retrieve: retrieveMock } },
        } as never,
        scope,
      ),
    ).rejects.toBeInstanceOf(Error);
    expect(retrieveMock).not.toHaveBeenCalled();
  });

  it("accepts non-empty tag IDs with one explicit knowledge base", async () => {
    const retrieveMock = vi.fn().mockResolvedValue(retrieveEnvelope());
    const service = {
      listKnowledgeCatalog: vi
        .fn()
        .mockResolvedValue(readyCatalog([{ id: "knowledge-a", knowledgeBaseId: "kb-a" }])),
      client: { search: { retrieve: retrieveMock } },
    };
    await retrieve("question", service as never, {
      knowledgeBaseId: "kb-a",
      tagIds: ["tag-a"],
    });
    expect(retrieveMock).toHaveBeenCalled();
  });
  it("forwards cross-base tags as explicitly bound mentions", async () => {
    const retrieveMock = vi.fn().mockResolvedValue(retrieveEnvelope());
    const service = {
      listKnowledgeCatalog: vi.fn().mockResolvedValue(
        readyCatalog([
          { id: "knowledge-a", knowledgeBaseId: "kb-a" },
          { id: "knowledge-b", knowledgeBaseId: "kb-b" },
        ]),
      ),
      client: { search: { retrieve: retrieveMock } },
    };
    const mentionedItems = [
      { id: "tag-a", type: "tag" as const, kb_id: "kb-a" },
      { id: "tag-b", type: "tag" as const, kb_id: "kb-b" },
    ];

    await retrieve("question", service as never, {
      knowledgeBaseIds: ["kb-a", "kb-b"],
      mentionedItems,
    });

    expect(retrieveMock).toHaveBeenCalledWith(
      {
        query: "question",
        knowledge_base_ids: ["kb-a", "kb-b"],
        mentioned_items: mentionedItems,
        chat_model_id: "model-1",
      },
      { timeout: 130_000 },
    );
  });
  it("rejects unavailable explicit scope without enhanced retrieval", async () => {
    const retrieveMock = vi.fn();
    const service = {
      listKnowledgeCatalog: vi
        .fn()
        .mockResolvedValue(readyCatalog([{ id: "knowledge-a", knowledgeBaseId: "kb-a" }])),
      client: { search: { retrieve: retrieveMock } },
    };

    await expect(
      retrieve("question", service as never, { knowledgeIds: ["knowledge-a", "knowledge-b"] }),
    ).rejects.toThrow("Invalid knowledge scope");
    expect(retrieveMock).not.toHaveBeenCalled();
  });
  it("does not invoke enhanced retrieval without enabled scope", async () => {
    const retrieveMock = vi.fn();
    await expect(
      retrieve("hello", {
        listKnowledgeCatalog: vi.fn().mockResolvedValue({ knowledgeBases: [], files: [] }),
        client: { search: { retrieve: retrieveMock } },
      } as never),
    ).resolves.toEqual({ units: [], results: [], uncitableContexts: [], snapshots: [] });
    expect(retrieveMock).not.toHaveBeenCalled();
  });
  it.each([
    ["missing", [{ id: "kb-a", name: "A" }]],
    [
      "conflicting",
      [
        { id: "kb-a", name: "A", summary_model_id: "model-1" },
        { id: "kb-b", name: "B", summary_model_id: "model-2" },
      ],
    ],
  ])("rejects %s summary models before enhanced retrieval", async (_, knowledgeBases) => {
    const retrieveMock = vi.fn();
    const catalog = readyCatalog(
      [
        { id: "knowledge-a", knowledgeBaseId: "kb-a" },
        ...(knowledgeBases.length > 1 ? [{ id: "knowledge-b", knowledgeBaseId: "kb-b" }] : []),
      ],
      knowledgeBases,
    );

    await expect(
      retrieve("question", {
        listKnowledgeCatalog: vi.fn().mockResolvedValue(catalog),
        client: { search: { retrieve: retrieveMock } },
      } as never),
    ).rejects.toThrow("Selected knowledge bases must share one configured summary model");
    expect(retrieveMock).not.toHaveBeenCalled();
  });
  it("unwraps empty greeting responses without inventing evidence", async () => {
    const retrieveMock = vi.fn().mockResolvedValue({
      rewrite_query: "hello",
      intent: "greeting",
      results: [],
    });
    const context = await retrieve("hello", {
      listKnowledgeCatalog: vi
        .fn()
        .mockResolvedValue(readyCatalog([{ id: "knowledge-1", knowledgeBaseId: "kb-1" }])),
      client: { search: { retrieve: retrieveMock } },
    } as never);

    expect(context).toEqual({ units: [], results: [], uncitableContexts: [], snapshots: [] });
  });
  it("uses a configurable retrieval timeout above the provider deadline", async () => {
    process.env.WEKNORA_RETRIEVAL_TIMEOUT_MS = "150000";
    const retrieveMock = vi.fn().mockResolvedValue(retrieveEnvelope());

    await retrieve("question", {
      listKnowledgeCatalog: vi
        .fn()
        .mockResolvedValue(readyCatalog([{ id: "knowledge-1", knowledgeBaseId: "kb-1" }])),
      client: { search: { retrieve: retrieveMock } },
    } as never);

    expect(retrieveMock).toHaveBeenCalledWith(
      { query: "question", knowledge_ids: ["knowledge-1"], chat_model_id: "model-1" },
      { timeout: 150_000 },
    );
  });
  it("forwards prior conversation history for query understanding", async () => {
    const retrieveMock = vi.fn().mockResolvedValue(retrieveEnvelope());
    const history = [
      { role: "user" as const, content: "Where is the login page?" },
      { role: "assistant" as const, content: "It is under Account." },
    ];

    await retrieve(
      "How do I fix it?",
      {
        listKnowledgeCatalog: vi
          .fn()
          .mockResolvedValue(readyCatalog([{ id: "knowledge-1", knowledgeBaseId: "kb-1" }])),
        client: { search: { retrieve: retrieveMock } },
      } as never,
      undefined,
      undefined,
      history,
    );

    expect(retrieveMock).toHaveBeenCalledWith(
      {
        query: "How do I fix it?",
        knowledge_ids: ["knowledge-1"],
        chat_model_id: "model-1",
        history,
      },
      { timeout: 130_000 },
    );
  });
  it("maps SDK timeouts to a typed retrieval timeout", async () => {
    process.env.WEKNORA_RETRIEVAL_TIMEOUT_MS = "45000";
    const retrieveMock = vi
      .fn()
      .mockRejectedValue(new TimeoutError(new Request("https://weknora.test/knowledge-retrieve")));

    await expect(
      retrieve("question", {
        listKnowledgeCatalog: vi
          .fn()
          .mockResolvedValue(readyCatalog([{ id: "knowledge-1", knowledgeBaseId: "kb-1" }])),
        client: { search: { retrieve: retrieveMock } },
      } as never),
    ).rejects.toMatchObject({
      name: "RetrievalTimeoutError",
      code: "retrieval_timeout",
      timeoutMs: 45_000,
      message: "资料检索超时，请重试。",
    } satisfies Partial<RetrievalTimeoutError>);
  });
  it("forwards the exact abort signal to enhanced retrieval", async () => {
    const controller = new AbortController();
    const retrieveMock = vi.fn().mockResolvedValue(retrieveEnvelope());
    await retrieve(
      "question",
      {
        listKnowledgeCatalog: vi
          .fn()
          .mockResolvedValue(readyCatalog([{ id: "knowledge-1", knowledgeBaseId: "kb-1" }])),
        client: { search: { retrieve: retrieveMock } },
      } as never,
      undefined,
      controller.signal,
    );

    expect(retrieveMock).toHaveBeenCalledWith(
      { query: "question", knowledge_ids: ["knowledge-1"], chat_model_id: "model-1" },
      { signal: controller.signal, timeout: 130_000 },
    );
  });
  it("returns invalid scope before invoking the answer generator", async () => {
    useDatabase();
    const sessions = new SessionService();
    const session = sessions.create(10000, "user-1", "A", "blank");
    const generator = { stream: vi.fn() };
    const searchMock = vi.fn();
    const service = {
      workspaceId: 10000,
      listKnowledgeCatalog: vi.fn().mockResolvedValue({ knowledgeBases: [], files: [] }),
      client: { search: { retrieve: searchMock } },
    };
    const turn = sessions.beginTurn(session.id, "user-1", 10000, "turn-1", "question");
    const events = [];

    for await (const event of new ChatService(
      sessions,
      service as never,
      generator as never,
    ).streamAnswer({
      sessionId: session.id,
      userId: "user-1",
      turnId: turn.turnId,
      message: "question",
      knowledgeIds: ["outside-workspace"],
    }))
      events.push(event);

    expect(events.at(-1)).toMatchObject({
      name: "error",
      data: { code: "invalid_knowledge_scope", message: "Invalid knowledge scope" },
    });
    expect(searchMock).not.toHaveBeenCalled();
    expect(generator.stream).not.toHaveBeenCalled();
  });
  it("answers without retrieval for an explicit empty scope", async () => {
    useDatabase();
    const sessions = new SessionService();
    const session = sessions.create(10000, "user-1", "A", "blank");
    const listKnowledgeCatalog = vi.fn();
    const retrieveMock = vi.fn();
    const generator = {
      stream: vi.fn(async function* () {
        yield "General answer.";
      }),
    };
    const turn = sessions.beginTurn(session.id, "user-1", 10000, "turn-2", "hello");
    const events = [];

    for await (const event of new ChatService(
      sessions,
      {
        workspaceId: 10000,
        listKnowledgeCatalog,
        client: { search: { retrieve: retrieveMock } },
      } as never,
      generator as never,
    ).streamAnswer({
      sessionId: session.id,
      userId: "user-1",
      turnId: turn.turnId,
      message: "hello",
      knowledgeIds: [],
    }))
      events.push(event);

    expect(listKnowledgeCatalog).not.toHaveBeenCalled();
    expect(retrieveMock).not.toHaveBeenCalled();
    expect(generator.stream).toHaveBeenCalledWith(
      {
        query: "hello",
        history: [],
        retrieval: { units: [], results: [], uncitableContexts: [], snapshots: [] },
      },
      expect.any(Object),
    );
    expect(events.at(-1)).toMatchObject({
      name: "complete",
      data: { parts: [{ type: "text", text: "General answer." }], references: [] },
    });
  });
  it("streams sanitized citations and persists sentence references", async () => {
    useDatabase();
    const sessions = new SessionService();
    const session = sessions.create(10000, "user-1", "A", "blank");
    const generator = {
      async *stream() {
        yield "Supported sentence.<ci";
        yield 'te ids="1"/>';
      },
    };
    const service = {
      workspaceId: 10000,
      listKnowledgeCatalog: vi.fn().mockResolvedValue({ knowledgeBases: [], files: [] }),
      client: { search: { retrieve: vi.fn() } },
    };
    const turn = sessions.beginTurn(session.id, "user-1", 10000, "turn-1", "question");
    const events = [];
    for await (const event of new ChatService(sessions, service as never, generator).streamAnswer({
      sessionId: session.id,
      userId: "user-1",
      turnId: turn.turnId,
      message: "question",
    }))
      events.push(event);
    expect(
      events
        .filter((event) => event.name === "delta")
        .map((event) => event.data.text)
        .join(""),
    ).toBe("Supported sentence.");
    expect(events.at(-1)).toMatchObject({
      name: "complete",
      data: {
        parts: [{ type: "text", text: "Supported sentence." }],
        references: [],
        citation_status: "degraded",
      },
    });
  });
  it("atomically persists citation integrity and every retrieval snapshot", () => {
    useDatabase();
    const sessions = new SessionService();
    const session = sessions.create(10000, "user-1", "Audit", "blank");
    const turn = sessions.beginTurn(session.id, "user-1", 10000, "audit-turn", "question");
    const diagnostics = {
      malformedTagCount: 0,
      unknownIdCount: 1,
      duplicateIdCount: 0,
      unboundTagCount: 0,
      missingCitationCount: 0,
    };
    const assistant = sessions.completeTurn(
      turn.turnId,
      [{ type: "text", text: "answer" }],
      [],
      "degraded",
      diagnostics,
      [
        {
          resultId: "result-1",
          knowledgeId: "knowledge-1",
          rank: 1,
          score: 0.9,
          matchType: "embedding",
          subChunkIds: ["chunk-1"],
          content: "first raw result",
          unitFingerprints: ["fingerprint-1"],
        },
        {
          resultId: "result-2",
          knowledgeId: "knowledge-2",
          rank: 2,
          score: 0.8,
          matchType: "keyword",
          subChunkIds: [],
          content: "second raw result",
          unitFingerprints: ["fingerprint-2"],
        },
      ],
    );
    expect(assistant).not.toBeNull();
    if (!assistant) throw new Error("Expected the active turn to complete");
    const persisted = sessions.get(session.id, "user-1").messages.items.at(-1);
    expect(persisted).toMatchObject({
      id: assistant.id,
      citation_status: "degraded",
      citation_diagnostics: diagnostics,
    });
    getDatabase()
      .sqlite.prepare("UPDATE chat_messages SET citation_diagnostics_json = ? WHERE id = ?")
      .run(
        JSON.stringify({
          malformedTagCount: 0,
          unknownIdCount: 1,
          duplicateIdCount: 0,
          unboundTagCount: 0,
        }),
        assistant.id,
      );
    expect(sessions.get(session.id, "user-1").messages.items.at(-1)).toMatchObject({
      citation_diagnostics: { missingCitationCount: 0 },
    });
    expect(
      getDatabase()
        .sqlite.prepare(
          "SELECT rank, result_id, knowledge_id, content FROM chat_retrieval_snapshots WHERE assistant_message_id = ? ORDER BY rank",
        )
        .all(assistant.id),
    ).toEqual([
      {
        rank: 1,
        result_id: "result-1",
        knowledge_id: "knowledge-1",
        content: "first raw result",
      },
      {
        rank: 2,
        result_id: "result-2",
        knowledge_id: "knowledge-2",
        content: "second raw result",
      },
    ]);
  });

  it("does not persist a late assistant after a turn is cancelled", () => {
    useDatabase();
    const sessions = new SessionService();
    const session = sessions.create(10000, "user-1", "Cancelled", "blank");
    const turn = sessions.beginTurn(session.id, "user-1", 10000, "cancel-turn", "question");

    expect(sessions.terminateTurn(turn.turnId, "cancelled")).toBe(true);
    expect(
      sessions.completeTurn(
        turn.turnId,
        [{ type: "text", text: "late answer" }],
        [],
        "complete",
        undefined,
        [],
      ),
    ).toBeNull();

    const detail = sessions.get(session.id, "user-1");
    expect(detail.active_turn).toBeNull();
    expect(detail.messages.items).toHaveLength(1);
    expect(detail.messages.items[0]).toMatchObject({
      role: "user",
      turn_status: "cancelled",
    });
  });

  it("reclaims stale active turns while reading session details", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
      useDatabase();
      const sessions = new SessionService();
      const session = sessions.create(10000, "user-1", "Stale", "blank");
      const turn = sessions.beginTurn(session.id, "user-1", 10000, "stale-turn", "question");
      vi.setSystemTime(new Date("2026-01-01T00:02:01.000Z"));

      const detail = sessions.get(session.id, "user-1");

      expect(detail.active_turn).toBeNull();
      expect(sessions.getTurn(session.id, "user-1", turn.turnId)).toMatchObject({
        status: "failed",
        errorCode: "TURN_STALE",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("initializes the session-management migration schema", () => {
    path = `/tmp/sjtu-migration-${crypto.randomUUID()}.db`;
    const sqlite = new Database(path);
    sqlite.pragma("foreign_keys = ON");
    const migrations = readdirSync("drizzle").filter((file) => /^\d{4}_.+\.sql$/.test(file));
    // The committed chain produces required user-scoped Card ownership.
    expect(migrations).toHaveLength(8);
    for (const migration of migrations)
      sqlite.exec(
        readFileSync(`drizzle/${migration}`, "utf8").replaceAll("--> statement-breakpoint", ""),
      );
    expect(
      sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '__drizzle%' ORDER BY name",
        )
        .all(),
    ).toEqual([
      { name: "app_auth_sessions" },
      { name: "app_oauth_transactions" },
      { name: "chat_messages" },
      { name: "chat_retrieval_snapshots" },
      { name: "chat_session_bootstraps" },
      { name: "chat_sessions" },
      { name: "chat_turns" },
      { name: "workspace_cards" },
    ]);
    expect(sqlite.prepare("PRAGMA foreign_key_list(chat_sessions)").all()).toEqual([]);
    expect(sqlite.prepare("PRAGMA foreign_key_list(workspace_cards)").all()).toEqual([]);
    expect(
      sqlite
        .prepare("PRAGMA table_info(chat_sessions)")
        .all()
        .map((column: unknown) =>
          column && typeof column === "object" && "name" in column ? column.name : undefined,
        ),
    ).toEqual([
      "id",
      "workspace_id",
      "title",
      "workflow_id",
      "auto_title_pending",
      "created_at",
      "updated_at",
      "user_id",
      "source_session_id",
      "source_message_id",
    ]);
    expect(
      sqlite
        .prepare("PRAGMA table_info(workspace_cards)")
        .all()
        .map((column: unknown) =>
          column && typeof column === "object" && "name" in column ? column.name : undefined,
        ),
    ).toEqual([
      "id",
      "workspace_id",
      "user_id",
      "content",
      "position",
      "source_session_id",
      "source_message_id",
      "created_at",
      "updated_at",
    ]);
    expect(sqlite.prepare("PRAGMA foreign_key_list(chat_messages)").all()).toMatchObject([
      { table: "chat_sessions", from: "session_id", to: "id", on_delete: "CASCADE" },
    ]);
    sqlite.exec(
      "INSERT INTO chat_sessions (id, workspace_id, user_id, title, workflow_id, auto_title_pending, created_at, updated_at) VALUES ('one', 10000, 'user-1', 'One', 'blank', 0, 'now', 'now'); INSERT INTO chat_sessions (id, workspace_id, user_id, title, workflow_id, auto_title_pending, created_at, updated_at) VALUES ('two', 10001, 'user-2', 'Two', 'blank', 0, 'now', 'now'); INSERT INTO chat_messages (id, session_id, sequence, role, parts_json, references_json, created_at) VALUES ('message', 'one', 1, 'user', '[]', '[]', 'now'); INSERT INTO workspace_cards (id, workspace_id, user_id, content, position, created_at, updated_at, source_session_id, source_message_id) VALUES ('card-one', 10000, 'user-1', 'One', 0, 'now', 'now', 'one', 'message'); INSERT INTO workspace_cards (id, workspace_id, user_id, content, position, created_at, updated_at, source_session_id, source_message_id) VALUES ('card-two', 10001, 'user-2', 'Two', 0, 'now', 'now', NULL, NULL);",
    );
    expect(() =>
      sqlite.exec(
        "INSERT INTO workspace_cards (id, workspace_id, user_id, content, position, created_at, updated_at) VALUES ('duplicate', 10000, 'user-1', 'Duplicate', 0, 'now', 'now')",
      ),
    ).toThrow();
    sqlite.exec("DELETE FROM chat_sessions WHERE id = 'one'");
    expect(sqlite.prepare("SELECT count(*) AS count FROM chat_messages").get()).toEqual({
      count: 0,
    });
    expect(
      sqlite
        .prepare(
          "SELECT source_session_id, source_message_id FROM workspace_cards WHERE id = 'card-one'",
        )
        .get(),
    ).toEqual({ source_session_id: "one", source_message_id: "message" });
    expect(
      sqlite
        .prepare("SELECT count(*) AS count FROM workspace_cards WHERE workspace_id = 10001")
        .get(),
    ).toEqual({ count: 1 });
    expect(sqlite.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(
      sqliteIndexNames(sqlite.prepare("PRAGMA index_list(app_oauth_transactions)").all()),
    ).toEqual(
      expect.arrayContaining([
        "ux_app_oauth_transactions_token_hash",
        "ix_app_oauth_transactions_expires_at",
      ]),
    );
    expect(sqliteIndexNames(sqlite.prepare("PRAGMA index_list(app_auth_sessions)").all())).toEqual(
      expect.arrayContaining([
        "ix_app_auth_sessions_idle_expires_at",
        "ix_app_auth_sessions_revoked_at",
      ]),
    );
    const snapshot = JSON.parse(readFileSync("drizzle/meta/0000_snapshot.json", "utf8")) as {
      tables: object;
    };
    const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as {
      entries: { idx: number; tag: string }[];
    };
    expect(Object.keys(snapshot.tables).sort()).toEqual([
      "chat_messages",
      "chat_sessions",
      "workspace_cards",
    ]);
    expect(journal.entries).toHaveLength(1);
    expect(journal.entries[0]).toMatchObject({ idx: 0, tag: migrations[0]?.replace(/\.sql$/, "") });
    sqlite.close();
  });
  it("forks at assistant and user messages with independent evidence and lineage", () => {
    useDatabase();
    const sessions = new SessionService();
    const source = sessions.create(10000, "user-1", "Original", "blank");
    const first = sessions.beginTurn(source.id, "user-1", 10000, "turn-1", "first question");
    const diagnostics = {
      malformedTagCount: 0,
      unknownIdCount: 1,
      duplicateIdCount: 0,
      unboundTagCount: 0,
      missingCitationCount: 0,
    };
    const reference = {
      id: "reference-1",
      ordinal: 1,
      document_id: "document-1",
      section_id: "section-1",
      evidence: { start: 0, end: 8, text: "Evidence" },
    };
    const firstAnswer = sessions.completeTurn(
      first.turnId,
      [{ type: "text", text: "first answer" }],
      [reference],
      "degraded",
      diagnostics,
      [
        {
          resultId: "result-1",
          knowledgeId: "knowledge-1",
          rank: 1,
          score: 0.9,
          matchType: "embedding",
          subChunkIds: ["chunk-1"],
          content: "retrieval evidence",
          unitFingerprints: ["fingerprint-1"],
        },
      ],
    );
    expect(firstAnswer).not.toBeNull();
    if (!firstAnswer) throw new Error("Expected the fork source turn to complete");
    const second = sessions.beginTurn(source.id, "user-1", 10000, "turn-2", "revise me");
    sessions.completeTurn(
      second.turnId,
      [{ type: "text", text: "later answer" }],
      [],
      "complete",
      undefined,
      [],
    );

    const assistantFork = sessions.fork(source.id, "user-1", firstAnswer.id);
    expect(assistantFork).toMatchObject({
      workspace_id: source.workspace_id,
      workflow_id: "blank",
      title: "Fork · Original",
      message_count: 2,
    });
    expect(assistantFork.messages.items.map((item) => item.parts)).toEqual([
      [{ type: "text", text: "first question" }],
      [{ type: "text", text: "first answer" }],
    ]);
    expect(assistantFork.messages.items.map((item) => item.id)).not.toEqual(
      sessions
        .get(source.id, "user-1")
        .messages.items.slice(0, 2)
        .map((item) => item.id),
    );
    expect(assistantFork.messages.items.every((item) => item.turn_id === null)).toBe(true);
    expect(assistantFork.messages.items[1]).toMatchObject({
      references: [reference],
      citation_status: "degraded",
      citation_diagnostics: diagnostics,
    });
    const { sqlite } = getDatabase();
    expect(
      sqlite
        .prepare("SELECT content FROM chat_retrieval_snapshots WHERE assistant_message_id = ?")
        .get(assistantFork.messages.items[1]?.id),
    ).toEqual({ content: "retrieval evidence" });
    expect(
      sqlite
        .prepare(
          "SELECT source_session_id, source_message_id, auto_title_pending FROM chat_sessions WHERE id = ?",
        )
        .get(assistantFork.id),
    ).toEqual({
      source_session_id: source.id,
      source_message_id: firstAnswer.id,
      auto_title_pending: 1,
    });
    expect(
      sessions.setGeneratedTitle(assistantFork.id, "user-1", "Generated branch title"),
    ).toMatchObject({ title: "Generated branch title" });
    expect(sessions.isAutoTitlePending(assistantFork.id, "user-1")).toBe(false);
    const manuallyRenamedFork = sessions.fork(source.id, "user-1", firstAnswer.id);
    sessions.rename(manuallyRenamedFork.id, "user-1", "Manual branch title");
    expect(
      sessions.setGeneratedTitle(manuallyRenamedFork.id, "user-1", "Generated title"),
    ).toBeNull();
    expect(sessions.get(manuallyRenamedFork.id, "user-1").title).toBe("Manual branch title");

    const userFork = sessions.fork(source.id, "user-1", second.userMessage.id);
    expect(userFork.messages.items.map((item) => item.parts)).toEqual(
      assistantFork.messages.items.map((item) => item.parts),
    );
    const nested = sessions.fork(assistantFork.id, "user-1", assistantFork.messages.items[1]!.id);
    sessions.delete(source.id, "user-1");
    expect(sessions.get(assistantFork.id, "user-1").message_count).toBe(2);
    expect(
      sqlite
        .prepare("SELECT source_session_id, source_message_id FROM chat_sessions WHERE id = ?")
        .get(nested.id),
    ).toEqual({
      source_session_id: assistantFork.id,
      source_message_id: assistantFork.messages.items[1]?.id,
    });
  });

  it("rolls back every fork row when copying evidence fails", () => {
    useDatabase();
    const sessions = new SessionService();
    const source = sessions.create(10000, "user-1", "Original", "blank");
    const message = sessions.addMessage(
      source.id,
      "user-1",
      "assistant",
      [{ type: "text", text: "answer" }],
      [],
    );
    const { sqlite } = getDatabase();
    sqlite.exec(
      `CREATE TRIGGER reject_fork_copy BEFORE INSERT ON chat_messages WHEN NEW.session_id != '${source.id}' BEGIN SELECT RAISE(ABORT, 'copy failed'); END;`,
    );
    expect(() => sessions.fork(source.id, "user-1", message.id)).toThrow("copy failed");
    expect(sessions.list(Number(source.workspace_id), "user-1", 100).items).toHaveLength(1);
  });
  it("bootstraps once, paginates sessions, renames them, and enforces ownership", () => {
    useDatabase();
    const sessions = new SessionService();
    const first = sessions.bootstrap(10000, "user-1");
    const repeated = sessions.bootstrap(10000, "user-1");
    expect(first.created).toBe(true);
    expect(repeated).toMatchObject({ created: false, session: { id: first.session.id } });
    expect(sessions.scope(first.session.id, "user-1")).toEqual({
      id: first.session.id,
      workspace_id: "10000",
    });

    const renamed = sessions.rename(first.session.id, "user-1", "Renamed session");
    expect(renamed.title).toBe("Renamed session");
    expect(() => sessions.get(first.session.id, "other-user")).toThrow("Session not found");

    sessions.create(10000, "user-1", "Second", "blank");
    const page = sessions.list(10000, "user-1", 1);
    expect(page.items).toHaveLength(1);
    expect(page.next_cursor).toBeTruthy();
    expect(sessions.list(10000, "user-1", 10, page.next_cursor ?? undefined).items).toHaveLength(1);
    expect(() => sessions.list(10000, "user-1", 10, "invalid")).toThrow("Invalid cursor");

    sessions.delete(first.session.id, "user-1");
    expect(() => sessions.get(first.session.id, "user-1")).toThrow("Session not found");
  });

  it("rejects ineligible targets and active source turns", () => {
    useDatabase();
    const sessions = new SessionService();
    const source = sessions.create(10000, "user-1", "Active", "blank");
    const turn = sessions.beginTurn(source.id, "user-1", 10000, "turn-key", "question");
    expect(() => sessions.fork(source.id, "user-1", turn.userMessage.id)).toThrow("Session busy");
    sessions.terminateTurn(turn.turnId, "failed", "provider_error");
    expect(() => sessions.fork(source.id, "user-1", crypto.randomUUID())).toThrow(
      "Session not found",
    );
    const failedAssistant = sessions.addMessage(
      source.id,
      "user-1",
      "assistant",
      [{ type: "text", text: "partial" }],
      [],
      turn.turnId,
    );
    expect(() => sessions.fork(source.id, "user-1", failedAssistant.id)).toThrow(
      "Session not found",
    );
  });
  it("isolates Card collections and ordering by Workspace member", () => {
    useDatabase();
    const cards = new CardService();
    const aliceFirst = cards.create(10000, "user-1", "Alice first");
    const aliceSecond = cards.create(10000, "user-1", "Alice second");
    const bobFirst = cards.create(10000, "user-2", "Bob first");
    const foreign = cards.create(10001, "user-1", "Foreign");

    expect(cards.list(10000, "user-1").map(({ id, position }) => ({ id, position }))).toEqual([
      { id: aliceFirst.id, position: 0 },
      { id: aliceSecond.id, position: 1 },
    ]);
    expect(cards.list(10000, "user-2").map(({ id, position }) => ({ id, position }))).toEqual([
      { id: bobFirst.id, position: 0 },
    ]);
    expect(() => cards.reorder(10000, "user-1", [aliceSecond.id])).toThrow("Invalid card order");
    expect(() => cards.reorder(10000, "user-1", [aliceFirst.id, bobFirst.id])).toThrow(
      "Invalid card order",
    );
    expect(
      cards.reorder(10000, "user-1", [aliceSecond.id, aliceFirst.id]).map((item) => item.id),
    ).toEqual([aliceSecond.id, aliceFirst.id]);
    expect(cards.list(10001, "user-1").map((item) => item.id)).toEqual([foreign.id]);
  });

  // Spec 4.1 and AC-1: anchored cards persist source IDs while legacy cards remain readable.
  it("persists immutable card anchors and maps legacy nullable anchors", () => {
    useDatabase();
    const cards = new CardService();
    const sessions = new SessionService();
    const source = sessions.create(10000, "user-1", "Source", "blank");
    const message = sessions.addMessage(
      source.id,
      "user-1",
      "assistant",
      [{ type: "text", text: "selected" }],
      [],
    );
    const anchored = cards.create(10000, "user-1", "Selected text", source.id, message.id);

    expect(cards.list(10000, "user-1")).toEqual([
      expect.objectContaining({
        id: anchored.id,
        source_session_id: source.id,
        source_message_id: message.id,
      }),
    ]);

    const updated = cards.update(10000, "user-1", anchored.id, "Rewritten text");
    expect(updated).toMatchObject({
      content: "Rewritten text",
      source_session_id: source.id,
      source_message_id: message.id,
    });
  });

  // Spec FR-1 and FR-3: source validation and lookup enforce owner, workspace, and message scope.
  it("validates anchored sources and returns a bounded window containing the target", () => {
    useDatabase();
    const cards = new CardService();
    const sessions = new SessionService();
    const source = sessions.create(10000, "user-1", "Source", "blank");
    const target = sessions.addMessage(
      source.id,
      "user-1",
      "user",
      [{ type: "text", text: "target" }],
      [],
    );
    for (let index = 0; index < 55; index += 1)
      sessions.addMessage(
        source.id,
        "user-1",
        "assistant",
        [{ type: "text", text: `later ${index}` }],
        [],
      );
    const other = sessions.create(10000, "user-1", "Other", "blank");
    const otherMessage = sessions.addMessage(
      other.id,
      "user-1",
      "user",
      [{ type: "text", text: "other" }],
      [],
    );
    const anchored = cards.create(10000, "user-1", "Target", source.id, target.id);

    expect(() =>
      sessions.requireMessageSource({
        sessionId: source.id,
        messageId: otherMessage.id,
        userId: "user-1",
        workspaceId: 10000,
      }),
    ).toThrow("Card source unavailable");
    expect(() =>
      sessions.requireMessageSource({
        sessionId: source.id,
        messageId: target.id,
        userId: "user-2",
        workspaceId: 10000,
      }),
    ).toThrow("Card source unavailable");
    expect(() =>
      sessions.requireMessageSource({
        sessionId: source.id,
        messageId: target.id,
        userId: "user-1",
        workspaceId: 10001,
      }),
    ).toThrow("Card source unavailable");

    const result = cards.source(10000, anchored.id, "user-1");
    expect(result.target_message_id).toBe(target.id);
    expect(result.session.messages.items).toHaveLength(50);
    expect(result.session.messages.items.map((item: { id: string }) => item.id)).toContain(
      target.id,
    );

    expect(() => cards.source(10001, anchored.id, "user-1")).toThrow("Card not found");

    sessions.delete(source.id, "user-1");
    expect(cards.list(10000, "user-1")).toContainEqual(
      expect.objectContaining({ id: anchored.id }),
    );
    expect(() => cards.source(10000, anchored.id, "user-1")).toThrow("Card source unavailable");
  });

  // Spec FR-2 and AC-2: updates validate code points and cannot cross workspace scope.
  it("validates card updates without changing foreign workspace cards", () => {
    useDatabase();
    const cards = new CardService();
    const sourceSessionId = crypto.randomUUID();
    const sourceMessageId = crypto.randomUUID();
    const card = cards.create(10000, "user-1", "Original", sourceSessionId, sourceMessageId);
    const boundaryContent = `${"a".repeat(4999)}\u{1F600}`;
    expect(
      Array.from(cards.update(10000, "user-1", card.id, boundaryContent).content),
    ).toHaveLength(5000);
    expect(() => cards.update(10000, "user-1", card.id, "   ")).toThrow("Invalid card content");
    expect(() => cards.update(10000, "user-1", card.id, `${"a".repeat(5000)}\u{1F600}`)).toThrow(
      "Invalid card content",
    );
    expect(() => cards.update(10001, "user-1", card.id, "Foreign rewrite")).toThrow(
      "Card not found",
    );
    expect(() => cards.update(10000, "user-2", card.id, "Foreign rewrite")).toThrow(
      "Card not found",
    );
    expect(cards.list(10000, "user-1")[0]).toMatchObject({
      content: boundaryContent,
      source_session_id: sourceSessionId,
      source_message_id: sourceMessageId,
    });
  });

  // Spec 2.2 and 4.2: deletes are scoped and compact positions for later reordering.
  it("deletes cards by workspace and compacts remaining positions", () => {
    useDatabase();
    const cards = new CardService();
    const first = cards.create(10000, "user-1", "First", crypto.randomUUID(), crypto.randomUUID());
    const second = cards.create(
      10000,
      "user-1",
      "Second",
      crypto.randomUUID(),
      crypto.randomUUID(),
    );
    const third = cards.create(10000, "user-1", "Third", crypto.randomUUID(), crypto.randomUUID());

    expect(() => cards.delete(10001, "user-1", second.id)).toThrow("Card not found");
    expect(() => cards.delete(10000, "user-2", second.id)).toThrow("Card not found");
    cards.delete(10000, "user-1", second.id);
    expect(cards.list(10000, "user-1").map(({ id, position }) => ({ id, position }))).toEqual([
      { id: first.id, position: 0 },
      { id: third.id, position: 1 },
    ]);
  });
});
