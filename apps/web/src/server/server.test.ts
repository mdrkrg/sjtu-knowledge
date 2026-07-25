import { readdirSync, readFileSync, rmSync } from "node:fs";
import type { KnowledgeRetrieveResult } from "@sjtu-knowledge/weknora-sdk";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { KnowledgeBaseSummary } from "@/shared/contracts";
import { CardService } from "./cards/service";
import { resolveRetrievedChunks, retrieve, splitEvidenceSentences } from "./chat/retrieval";
import { ChatService } from "./chat/service";
import { closeDatabase, getDatabase } from "./db/client";
import { getDocument } from "./documents/catalog";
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
      created_at text not null, updated_at text not null
    );
    CREATE INDEX ix_chat_sessions_owner_workspace_updated
      ON chat_sessions(user_id, workspace_id, updated_at, id);
    CREATE TABLE chat_messages (
      id text primary key, session_id text not null references chat_sessions(id) on delete cascade,
      sequence integer not null, turn_id text, role text not null,
      parts_json text not null, references_json text not null, created_at text not null
    );
    CREATE UNIQUE INDEX ux_chat_messages_session_sequence
      ON chat_messages(session_id, sequence);
    CREATE INDEX ix_chat_messages_session_sequence ON chat_messages(session_id, sequence);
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
      id text primary key, workspace_id integer not null, content text not null,
      position integer not null, created_at text not null, updated_at text not null
    );
    CREATE UNIQUE INDEX ux_workspace_cards_workspace_position
      ON workspace_cards(workspace_id, position);
  `);
};

type TestChunk = { content?: string; start_at: number; end_at: number };
const retrieveResult = (
  markdown: string,
  id: string,
  chunk: TestChunk,
  score = 1,
): KnowledgeRetrieveResult =>
  ({
    id,
    knowledge_id: "knowledge-1",
    content: chunk.content ?? markdown.slice(chunk.start_at, chunk.end_at),
    start_at: chunk.start_at,
    end_at: chunk.end_at,
    score,
  }) as KnowledgeRetrieveResult;
const retrieveEnvelope = (results: KnowledgeRetrieveResult[] = []) => ({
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
const artifactService = (
  markdown: string,
  manifest: Record<string, unknown>,
  chunks: Readonly<Record<string, TestChunk>>,
) => {
  const getArtifact = vi.fn((_: string, type: string) =>
    Promise.resolve({
      knowledge_id: "knowledge-1",
      content: type === "markdown" ? markdown : JSON.stringify(manifest),
    }),
  );
  const getChunk = vi.fn((id: string) => {
    const chunk = chunks[id];
    if (!chunk) return Promise.reject(new Error("missing test chunk"));
    return Promise.resolve({
      id,
      knowledge_id: "knowledge-1",
      ...chunk,
      content: chunk.content ?? markdown.slice(chunk.start_at, chunk.end_at),
    });
  });
  const downloadFile = vi.fn();
  return {
    getArtifact,
    getChunk,
    downloadFile,
    service: {
      workspaceId: 1,
      client: {
        knowledgeBases: {
          list: vi.fn().mockResolvedValue([{ id: "kb-1", tenant_id: 1 }]),
          downloadFile,
        },
        knowledge: {
          get: vi.fn().mockResolvedValue({
            id: "knowledge-1",
            title: "Document",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact,
          getChunk,
        },
      },
    },
  };
};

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
  it("retrieves ordered sentence evidence through scoped enhanced retrieval", async () => {
    const markdown = "# Heading\nDr. Li released v1.2.\nVisit https://example.test/a.\n";
    const canonicalChunk = { start_at: 10, end_at: markdown.length - 1 };
    const result = {
      ...retrieveResult(markdown, "chunk-1", canonicalChunk, 0.9),
      content: "Search excerpt",
      matched_content: "Matched search excerpt",
    } as KnowledgeRetrieveResult;
    const retrieveMock = vi.fn().mockResolvedValue(retrieveEnvelope([result]));
    const getChunk = vi.fn().mockResolvedValue({
      id: "chunk-1",
      knowledge_id: "knowledge-1",
      ...canonicalChunk,
      content: markdown.slice(canonicalChunk.start_at, canonicalChunk.end_at),
    });
    const service = {
      workspaceId: 1,
      listKnowledgeCatalog: vi
        .fn()
        .mockResolvedValue(readyCatalog([{ id: "knowledge-1", knowledgeBaseId: "kb-1" }])),
      client: {
        search: { retrieve: retrieveMock },
        knowledgeBases: { list: vi.fn().mockResolvedValue([{ id: "kb-1", tenant_id: 1 }]) },
        knowledge: {
          get: vi.fn().mockResolvedValue({
            id: "knowledge-1",
            title: "Document",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact: vi.fn((_: string, type: string) =>
            Promise.resolve({
              knowledge_id: "knowledge-1",
              content: type === "markdown" ? markdown : "{}",
            }),
          ),
          getChunk,
        },
      },
    };
    const context = await retrieve("question", service as never, ["knowledge-1"]);
    expect(retrieveMock).toHaveBeenCalledWith({
      query: "question",
      knowledge_ids: ["knowledge-1"],
      chat_model_id: "model-1",
    });
    expect(getChunk).toHaveBeenCalledWith("chunk-1");
    expect(context.retrievedChunks).toEqual([
      {
        chunkId: "chunk-1",
        text: "Search excerpt",
        score: 0.9,
        citations: [expect.any(Object)],
      },
    ]);
    expect(context.sentences.map((sentence) => [sentence.id, sentence.text])).toEqual([
      [1, "Dr. Li released v1.2."],
      [2, "Visit https://example.test/a."],
    ]);
  });
  it("expands direct-load sub-chunks into exact citation evidence", async () => {
    const image = "![diagram](local://tenant/exports/waterfall.png)";
    const definition = "瀑布模型是一种按顺序推进软件生命周期阶段的开发模型。";
    const markdown = `${image}\n${definition}`;
    const definitionStart = markdown.indexOf(definition);
    const fixture = artifactService(
      markdown,
      {
        "local://tenant/exports/waterfall.png": {
          serving_url: "local://tenant/exports/waterfall.png",
          original_refs: [],
          mime_type: "image/png",
          size: 1,
        },
      },
      {
        image: { start_at: 0, end_at: image.length },
        definition: { start_at: definitionStart, end_at: markdown.length },
      },
    );
    const result = {
      ...retrieveResult(markdown, "image", { start_at: 0, end_at: image.length }, 0.9),
      content: markdown,
      match_type: "direct_load",
      sub_chunk_id: ["image", "definition", "definition"],
    } as KnowledgeRetrieveResult;
    const retrieveMock = vi.fn().mockResolvedValue(retrieveEnvelope([result]));
    const service = {
      ...fixture.service,
      listKnowledgeCatalog: vi
        .fn()
        .mockResolvedValue(readyCatalog([{ id: "knowledge-1", knowledgeBaseId: "kb-1" }])),
      client: { ...fixture.service.client, search: { retrieve: retrieveMock } },
    };

    const context = await retrieve("什么是瀑布模型", service as never, ["knowledge-1"]);

    expect(context.retrievedChunks).toEqual([
      {
        chunkId: "image",
        text: markdown,
        score: 0.9,
        citations: [
          expect.objectContaining({ chunkId: "image" }),
          expect.objectContaining({ chunkId: "definition", text: definition }),
        ],
      },
    ]);
    expect(context.sentences.map((sentence) => sentence.text)).toEqual([definition]);
    expect(fixture.getChunk).toHaveBeenCalledTimes(2);
    expect(fixture.getChunk).toHaveBeenCalledWith("image");
    expect(fixture.getChunk).toHaveBeenCalledWith("definition");
  });
  it("keeps enhanced results uncitable when canonical chunks cannot be loaded", async () => {
    const result = {
      ...retrieveResult("Search context.", "missing", { start_at: 0, end_at: 15 }),
      matched_content: "Matched search context.",
    } as KnowledgeRetrieveResult;
    const context = await retrieve(
      "question",
      {
        listKnowledgeCatalog: vi
          .fn()
          .mockResolvedValue(readyCatalog([{ id: "knowledge-1", knowledgeBaseId: "kb-1" }])),
        client: {
          search: { retrieve: vi.fn().mockResolvedValue(retrieveEnvelope([result])) },
          knowledge: { getChunk: vi.fn().mockRejectedValue(new Error("missing chunk")) },
        },
      } as never,
      ["knowledge-1"],
    );

    expect(context.retrievedChunks).toEqual([
      { chunkId: "missing", text: "Search context.", score: 1, citations: [] },
    ]);
    expect(context.sentences).toEqual([]);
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
    expect(retrieveMock).toHaveBeenCalledWith({
      query: "question",
      knowledge_ids: ["knowledge-a", "knowledge-b"],
      chat_model_id: "model-1",
    });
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

    await retrieve("question", service as never, ["knowledge-b", "knowledge-a", "knowledge-b"]);

    expect(retrieveMock).toHaveBeenCalledWith({
      query: "question",
      knowledge_ids: ["knowledge-b", "knowledge-a"],
      chat_model_id: "model-1",
    });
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
      retrieve("question", service as never, ["knowledge-a", "knowledge-b"]),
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
    ).resolves.toEqual({ retrievedChunks: [], sentences: [] });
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

    expect(context).toEqual({ retrievedChunks: [], sentences: [] });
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
      { signal: controller.signal },
    );
  });
  it("rewrites contained images once and maps following text into rendered coordinates", async () => {
    const first = "![one](local://tenant/exports/a.png)";
    const removed = "![removed](unmapped.png)";
    const second = '![two](images/b.png "figure")';
    const markdown = `Lead.\n${first}\n${removed}\n${second}\nEvidence after images.`;
    const firstReplacement =
      "![one](/api/documents/knowledge-1/images?file_path=local%3A%2F%2Ftenant%2Fexports%2Fa.png&workspace_id=1)";
    const secondReplacement =
      '![two](/api/documents/knowledge-1/images?file_path=local%3A%2F%2Ftenant%2Fexports%2Fb.png&workspace_id=1 "figure")';
    const rendered = `Lead.\n${firstReplacement}\n\n${secondReplacement}\nEvidence after images.`;
    const chunkStart = markdown.indexOf(first);
    const evidenceStart = markdown.indexOf("Evidence");
    const fixture = artifactService(
      markdown,
      {
        "local://tenant/exports/a.png": {
          serving_url: "local://tenant/exports/a.png",
          original_refs: [],
          mime_type: "image/png",
          size: 1,
        },
        "local://tenant/exports/b.png": {
          serving_url: "local://tenant/exports/b.png",
          original_refs: ["images/b.png"],
          mime_type: "image/jpeg",
          size: 2,
        },
      },
      {
        contained: { start_at: chunkStart, end_at: markdown.length },
        after: { start_at: evidenceStart, end_at: markdown.length },
      },
    );
    const chunks = await resolveRetrievedChunks(
      [
        retrieveResult(markdown, "contained", {
          start_at: chunkStart,
          end_at: markdown.length,
        }),
        retrieveResult(
          markdown,
          "after",
          { start_at: evidenceStart, end_at: markdown.length },
          0.9,
        ),
      ],
      new Set(["knowledge-1"]),
      fixture.service as never,
    );

    expect(chunks[0]?.citations[0]).toEqual({
      chunkId: "contained",
      documentId: "knowledge-1",
      sectionId: "knowledge-1-0",
      text: rendered.slice(chunkStart),
      start: chunkStart,
      end: rendered.length,
      score: 1,
    });
    expect(chunks[1]?.citations[0]).toMatchObject({
      chunkId: "after",
      text: "Evidence after images.",
      start: rendered.indexOf("Evidence"),
      end: rendered.length,
    });
    const sentences = splitEvidenceSentences(chunks.flatMap((chunk) => chunk.citations));
    expect(sentences.map((sentence) => sentence.text)).toEqual(["Evidence after images."]);
    for (const sentence of sentences)
      expect(rendered.slice(sentence.start, sentence.end)).toBe(sentence.text);
    expect(fixture.getArtifact).toHaveBeenCalledTimes(2);
    expect(fixture.getArtifact).toHaveBeenCalledWith("knowledge-1", "markdown");
    expect(fixture.getArtifact).toHaveBeenCalledWith("knowledge-1", "image_manifest");
    expect(fixture.getChunk).toHaveBeenCalledTimes(2);
    expect(fixture.downloadFile).not.toHaveBeenCalled();
  });

  it("adopts every in-scope result while limiting citations to exact rendered ranges", async () => {
    const image = "![image](local://tenant/exports/a.png)";
    const markdown = `Before.${image}After.\n# Next\nOther.`;
    const imageStart = markdown.indexOf(image);
    const imageEnd = imageStart + image.length;
    const nextSection = markdown.indexOf("# Next");
    const candidates: Array<[string, TestChunk]> = [
      ["beforeTouch", { start_at: 0, end_at: imageStart }],
      ["contained", { start_at: imageStart, end_at: imageEnd }],
      ["startCut", { start_at: imageStart + 1, end_at: nextSection }],
      ["endCut", { start_at: 0, end_at: imageEnd - 1 }],
      ["afterTouch", { start_at: imageEnd, end_at: nextSection }],
      ["summary", { content: "Generated summary", start_at: 0, end_at: 0 }],
      ["mismatch", { content: "Different", start_at: 0, end_at: imageStart }],
      ["crossSection", { start_at: imageStart, end_at: markdown.length }],
    ];
    const fixture = artifactService(
      markdown,
      {
        "local://tenant/exports/a.png": {
          serving_url: "local://tenant/exports/a.png",
          original_refs: [],
          mime_type: "image/png",
          size: 1,
        },
      },
      Object.fromEntries(candidates),
    );
    const chunks = await resolveRetrievedChunks(
      candidates.map(([id, chunk], index) => retrieveResult(markdown, id, chunk, 1 - index / 10)),
      new Set(["knowledge-1"]),
      fixture.service as never,
    );

    expect(chunks.map((chunk) => chunk.chunkId)).toEqual(candidates.map(([id]) => id));
    expect(chunks.map((chunk) => chunk.text)).toEqual(
      candidates.map(([, chunk]) => chunk.content ?? markdown.slice(chunk.start_at, chunk.end_at)),
    );
    expect(chunks.map((chunk) => chunk.citations[0]?.chunkId)).toEqual([
      "beforeTouch",
      "contained",
      undefined,
      undefined,
      "afterTouch",
      undefined,
      undefined,
      undefined,
    ]);
    expect(chunks[0]?.citations[0]).toMatchObject({ text: "Before.", start: 0, end: imageStart });
    expect(chunks[1]?.citations[0]?.text).toBe(
      "![image](/api/documents/knowledge-1/images?file_path=local%3A%2F%2Ftenant%2Fexports%2Fa.png&workspace_id=1)",
    );
    expect(chunks[4]?.citations[0]).toMatchObject({ text: "After.\n" });
    expect(fixture.getArtifact).toHaveBeenCalledTimes(2);
    expect(fixture.getChunk).toHaveBeenCalledTimes(candidates.length);
  });

  it("resolves mapped and deleted pure images without creating image evidence", async () => {
    const mapped = "![mapped](local://tenant/exports/a.png)";
    const removed = "![removed](unmapped.png)";
    const mixed = `Mixed ${mapped} Tail.`;
    const markdown = `${mapped}\n${removed}\n${mixed}`;
    const mappedStart = 0;
    const removedStart = markdown.indexOf(removed);
    const mixedStart = markdown.indexOf(mixed);
    const fixture = artifactService(
      markdown,
      {
        "local://tenant/exports/a.png": {
          serving_url: "local://tenant/exports/a.png",
          original_refs: [],
          mime_type: "image/png",
          size: 1,
        },
      },
      {
        mapped: { start_at: mappedStart, end_at: mapped.length },
        removed: { start_at: removedStart, end_at: removedStart + removed.length },
        mixed: { start_at: mixedStart, end_at: markdown.length },
      },
    );
    const chunks = await resolveRetrievedChunks(
      [
        retrieveResult(markdown, "mapped", { start_at: mappedStart, end_at: mapped.length }),
        retrieveResult(markdown, "removed", {
          start_at: removedStart,
          end_at: removedStart + removed.length,
        }),
        retrieveResult(markdown, "mixed", { start_at: mixedStart, end_at: markdown.length }),
      ],
      new Set(["knowledge-1"]),
      fixture.service as never,
    );

    expect(chunks[0]?.citations[0]?.text).toMatch(
      /^!\[mapped\]\(\/api\/documents\/knowledge-1\/images\?/,
    );
    expect(chunks[1]?.citations[0]).toMatchObject({ text: "" });
    expect(chunks[1]?.citations[0]?.start).toBe(chunks[1]?.citations[0]?.end);
    const mappedSentences = splitEvidenceSentences(chunks[0]?.citations ?? []);
    const removedSentences = splitEvidenceSentences(chunks[1]?.citations ?? []);
    expect(mappedSentences).toEqual([]);
    expect(removedSentences).toEqual([]);

    const mixedChunk = chunks[2]?.citations[0];
    expect(mixedChunk).toBeDefined();
    const mixedSentences = splitEvidenceSentences(mixedChunk ? [mixedChunk] : []);
    expect(mixedSentences.some((sentence) => sentence.text.includes("Mixed"))).toBe(true);
    expect(mixedSentences.some((sentence) => sentence.text.includes("Tail."))).toBe(true);
    expect(JSON.stringify(mixedSentences)).not.toContain("local://");
    expect(JSON.stringify(mixedSentences)).not.toContain("tenant/exports/");
    expect(JSON.stringify(mixedSentences)).toContain("/api/documents/knowledge-1/images?");
    for (const sentence of mixedSentences) {
      const relativeStart = sentence.start - (mixedChunk?.start ?? 0);
      expect(mixedChunk?.text.slice(relativeStart, relativeStart + sentence.text.length)).toBe(
        sentence.text,
      );
    }
  });
  it("propagates cancellation while loading document artifacts", async () => {
    const controller = new AbortController();
    const cancellation = new DOMException("The operation was aborted.", "AbortError");
    const fixture = artifactService(
      "Evidence.",
      {},
      {
        chunk: { start_at: 0, end_at: 9 },
      },
    );
    fixture.getArtifact.mockImplementation((_, type) => {
      if (type === "image_manifest") {
        controller.abort();
        return Promise.reject(cancellation);
      }
      return Promise.resolve({ knowledge_id: "knowledge-1", content: "Evidence." });
    });

    await expect(
      resolveRetrievedChunks(
        [retrieveResult("Evidence.", "chunk", { start_at: 0, end_at: 9 })],
        new Set(["knowledge-1"]),
        fixture.service as never,
        controller.signal,
      ),
    ).rejects.toBe(cancellation);
    expect(fixture.getChunk).toHaveBeenCalledWith("chunk", { signal: controller.signal });
  });

  it("loads canonical chunks for citation mapping", async () => {
    const markdown = "First. Second.";
    const fixture = artifactService(
      markdown,
      {},
      {
        first: { start_at: 0, end_at: 6 },
        second: { start_at: 7, end_at: 14 },
      },
    );
    const chunks = await resolveRetrievedChunks(
      [
        retrieveResult(markdown, "first", { start_at: 0, end_at: 6 }),
        retrieveResult(markdown, "second", { start_at: 7, end_at: 14 }),
      ],
      new Set(["knowledge-1"]),
      fixture.service as never,
    );

    expect(chunks).toHaveLength(2);
    expect(chunks.every((chunk) => chunk.citations.length === 1)).toBe(true);
    expect(fixture.getChunk).toHaveBeenCalledTimes(2);
  });
  it("assigns stable evidence IDs and retains duplicate text at distinct offsets", () => {
    const sentences = splitEvidenceSentences([
      {
        chunkId: "one",
        documentId: "doc",
        sectionId: "section",
        text: "Same. Same.",
        start: 3,
        end: 14,
        score: 1,
      },
    ]);
    expect(sentences.map((sentence) => [sentence.id, sentence.start, sentence.text])).toEqual([
      [1, 3, "Same."],
      [2, 9, "Same."],
    ]);
  });
  it("rejects unsplittable whole chunks without dropping precise sentences", () => {
    const sentences = splitEvidenceSentences([
      {
        chunkId: "whole",
        documentId: "doc",
        sectionId: "section",
        text: "Whole chunk without sentence boundary",
        start: 0,
        end: 37,
        score: 1,
      },
      {
        chunkId: "precise",
        documentId: "doc",
        sectionId: "section",
        text: "Exact evidence.",
        start: 40,
        end: 55,
        score: 1,
      },
    ]);
    expect(sentences.map((sentence) => [sentence.id, sentence.text])).toEqual([
      [1, "Exact evidence."],
    ]);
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
        retrievedChunks: [],
        sentences: [],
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
        yield 'te id="1"/>';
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
      data: { parts: [{ type: "text", text: "Supported sentence." }], references: [] },
    });
  });
  it("parses only valid sentence-terminal citations and reuses references", () => {
    const evidence = [
      {
        id: 12,
        chunkId: "chunk",
        documentId: "doc",
        sectionId: "section",
        text: "Evidence.",
        start: 2,
        end: 11,
        score: 1,
      },
    ];
    const parsed = new ChatService().parseAnswer(
      'A fact.<cite id="12"/> Another fact.<cite id="12"/> Invalid<cite id="0"/>',
      evidence,
    );
    expect(parsed.parts).toMatchObject([
      { type: "claim", text: "A fact." },
      { type: "claim", text: " Another fact." },
      { type: "text", text: " Invalid" },
    ]);
    expect(parsed.references).toHaveLength(1);
    expect(parsed.references[0]).not.toHaveProperty("ordinal");
    expect(parsed.parts[0]).toMatchObject({ reference_ids: [parsed.references[0]?.id] });
    expect(parsed.parts[1]).toMatchObject({ reference_ids: [parsed.references[0]?.id] });
  });
  it("accepts citation tags with model-generated whitespace around the self-closing slash", () => {
    const evidence = [
      {
        id: 12,
        chunkId: "chunk",
        documentId: "doc",
        sectionId: "section",
        text: "Evidence.",
        start: 2,
        end: 11,
        score: 1,
      },
    ];

    const parsed = new ChatService().parseAnswer(
      'A fact.<cite id="12" /> Another fact.<cite id="12"/ > Third fact.<cite id=\'12\'></cite>',
      evidence,
    );

    expect(parsed.references).toHaveLength(1);
    expect(parsed.parts).toEqual([
      { type: "claim", text: "A fact.", reference_ids: [parsed.references[0]?.id] },
      { type: "claim", text: " Another fact.", reference_ids: [parsed.references[0]?.id] },
      { type: "claim", text: " Third fact.", reference_ids: [parsed.references[0]?.id] },
    ]);
  });
  it("places citations at list item boundaries and strips raw tags", () => {
    const evidence = [
      {
        id: 19,
        chunkId: "one",
        documentId: "doc",
        sectionId: "section",
        text: "Date.",
        start: 0,
        end: 5,
        score: 1,
      },
      {
        id: 20,
        chunkId: "two",
        documentId: "doc",
        sectionId: "section",
        text: "Group.",
        start: 6,
        end: 12,
        score: 1,
      },
      {
        id: 22,
        chunkId: "three",
        documentId: "doc",
        sectionId: "section",
        text: "Iteration.",
        start: 13,
        end: 23,
        score: 1,
      },
    ];
    const parsed = new ChatService().parseAnswer(
      '- 评估日期 <cite id="19"/>\n- 组号 <cite id="20"/>\n- 迭代名称 <cite id="22"/>',
      evidence,
    );
    expect(parsed.parts).toEqual([
      { type: "claim", text: "- 评估日期 ", reference_ids: [parsed.references[0]?.id] },
      { type: "text", text: "\n" },
      { type: "claim", text: "- 组号 ", reference_ids: [parsed.references[1]?.id] },
      { type: "text", text: "\n" },
      { type: "claim", text: "- 迭代名称 ", reference_ids: [parsed.references[2]?.id] },
    ]);
    expect(parsed.parts.every((part) => !part.text.includes("<cite"))).toBe(true);
    expect(parsed.references).toHaveLength(3);
    expect(parsed.references.every((reference) => !("ordinal" in reference))).toBe(true);
  });
  it("initializes the session-management migration schema", () => {
    path = `/tmp/sjtu-migration-${crypto.randomUUID()}.db`;
    const sqlite = new Database(path);
    sqlite.pragma("foreign_keys = ON");
    const migrations = readdirSync("drizzle").filter((file) => /^\d{4}_.+\.sql$/.test(file));
    expect(migrations).toHaveLength(4);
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
      { name: "chat_session_bootstraps" },
      { name: "chat_sessions" },
      { name: "chat_turns" },
      { name: "workspace_cards" },
    ]);
    expect(sqlite.prepare("PRAGMA foreign_key_list(chat_sessions)").all()).toEqual([]);
    expect(sqlite.prepare("PRAGMA foreign_key_list(workspace_cards)").all()).toEqual([]);
    expect(sqlite.prepare("PRAGMA foreign_key_list(chat_messages)").all()).toMatchObject([
      { table: "chat_sessions", from: "session_id", to: "id", on_delete: "CASCADE" },
    ]);
    sqlite.exec(
      "INSERT INTO chat_sessions (id, workspace_id, user_id, title, workflow_id, auto_title_pending, created_at, updated_at) VALUES ('one', 10000, 'user-1', 'One', 'blank', 0, 'now', 'now'); INSERT INTO chat_sessions (id, workspace_id, user_id, title, workflow_id, auto_title_pending, created_at, updated_at) VALUES ('two', 10001, 'user-2', 'Two', 'blank', 0, 'now', 'now'); INSERT INTO chat_messages (id, session_id, sequence, role, parts_json, references_json, created_at) VALUES ('message', 'one', 1, 'user', '[]', '[]', 'now'); INSERT INTO workspace_cards VALUES ('card-one', 10000, 'One', 0, 'now', 'now'); INSERT INTO workspace_cards VALUES ('card-two', 10001, 'Two', 0, 'now', 'now');",
    );
    expect(() =>
      sqlite.exec(
        "INSERT INTO workspace_cards VALUES ('duplicate', 10000, 'Duplicate', 0, 'now', 'now')",
      ),
    ).toThrow();
    sqlite.exec("DELETE FROM chat_sessions WHERE id = 'one'");
    expect(sqlite.prepare("SELECT count(*) AS count FROM chat_messages").get()).toEqual({
      count: 0,
    });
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
  it("forks ordered messages independently and rolls back a failed copy", () => {
    useDatabase();
    const sessions = new SessionService();
    const source = sessions.create(10000, "user-1", "Original", "blank");
    sessions.addMessage(source.id, "user-1", "user", [{ type: "text", text: "first" }], []);
    sessions.addMessage(source.id, "user-1", "assistant", [{ type: "text", text: "second" }], []);
    const fork = sessions.fork(source.id, "user-1");
    expect(fork).toMatchObject({
      workspace_id: source.workspace_id,
      workflow_id: "blank",
      title: "Fork · Original",
    });
    expect(fork.messages.items.map((item) => item.parts)).toEqual(
      sessions.get(source.id, "user-1").messages.items.map((item) => item.parts),
    );
    expect(fork.messages.items.map((item) => item.id)).not.toEqual(
      sessions.get(source.id, "user-1").messages.items.map((item) => item.id),
    );
    sessions.addMessage(fork.id, "user-1", "user", [{ type: "text", text: "fork only" }], []);
    expect(sessions.get(source.id, "user-1").message_count).toBe(2);
    const { sqlite } = getDatabase();
    sqlite.exec(
      `CREATE TRIGGER reject_fork_copy BEFORE INSERT ON chat_messages WHEN NEW.session_id != '${source.id}' BEGIN SELECT RAISE(ABORT, 'copy failed'); END;`,
    );
    expect(() => sessions.fork(source.id, "user-1")).toThrow("copy failed");
    expect(sessions.list(Number(source.workspace_id), "user-1", 100).items).toHaveLength(2);
  });
  it("isolates cards and validates complete reorderings by external tenant ID", () => {
    useDatabase();
    const cards = new CardService();
    const sessions = new SessionService();
    const first = 10000;
    const second = 10001;
    const a = cards.create(first, "A");
    const b = cards.create(first, "B");
    const foreign = cards.create(second, "Foreign");
    expect(cards.list(second).map((item) => item.id)).toEqual([foreign.id]);
    expect(() => cards.reorder(first, [b.id])).toThrow("Invalid card order");
    expect(() => cards.reorder(first, [a.id, foreign.id])).toThrow("Invalid card order");
    expect(cards.reorder(first, [b.id, a.id]).map((item) => item.id)).toEqual([b.id, a.id]);
    const session = sessions.create(first, "user-1", "Isolated", "blank");
    expect(sessions.list(second, "user-1", 100).items).toEqual([]);
    expect(sessions.get(session.id, "user-1").workspace_id).toBe(String(first));
  });
});
