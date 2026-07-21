import { readFileSync, rmSync } from "node:fs";
import type {
  SearchResult,
  StatelessChatEvent,
  StatelessChatInput,
} from "@sjtu-knowledge/weknora-sdk";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CardService } from "./cards/service";
import { resolveRetrievedChunks, retrieve } from "./chat/retrieval";
import { ChatService } from "./chat/service";
import { closeDatabase, getDatabase } from "./db/client";
import { getDocument } from "./documents/catalog";
import { SessionService } from "./sessions/service";
import { createWeKnoraService, getConfiguredWeKnoraService } from "./weknora/client";

import { WorkspaceService } from "./workspaces/service";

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
  sqlite.exec(
    "CREATE TABLE workspaces (id integer primary key, name text not null, description text not null default '', status text not null default 'active', created_at text not null, updated_at text not null); CREATE TABLE mock_users (id text primary key, username text not null unique, email text not null unique, avatar text, home_tenant_id integer not null); CREATE TABLE organizations (id text primary key, tenant_id integer not null unique references workspaces(id) on delete cascade, name text not null, description text not null default '', owner_id text not null references mock_users(id), created_at text not null, updated_at text not null); CREATE TABLE organization_members (id text primary key, organization_id text not null references organizations(id) on delete cascade, user_id text not null references mock_users(id), role text not null, joined_at text not null, unique(organization_id,user_id)); CREATE TABLE workspace_knowledge_bases (id text primary key, tenant_id integer not null references workspaces(id) on delete cascade, name text not null, created_at text not null, updated_at text not null); CREATE TABLE knowledge_base_shares (id text primary key, knowledge_base_id text not null references workspace_knowledge_bases(id) on delete cascade, organization_id text not null references organizations(id) on delete cascade, permission text not null, created_at text not null, unique(knowledge_base_id,organization_id)); CREATE TABLE chat_sessions (id text primary key, workspace_id integer not null references workspaces(id) on delete cascade, title text not null, workflow_id text not null, auto_title_pending integer not null default false, created_at text not null, updated_at text not null); CREATE TABLE chat_messages (id text primary key, session_id text not null references chat_sessions(id) on delete cascade, role text not null, parts_json text not null, references_json text not null, created_at text not null); CREATE INDEX ix_chat_messages_session_created ON chat_messages(session_id, created_at); CREATE TABLE workspace_cards (id text primary key, workspace_id integer not null references workspaces(id) on delete cascade, content text not null, position integer not null, created_at text not null, updated_at text not null); CREATE UNIQUE INDEX ux_workspace_cards_workspace_position ON workspace_cards(workspace_id, position); INSERT INTO workspaces VALUES (10000, 'Test', '', 'active', 'now', 'now'); INSERT INTO mock_users VALUES ('mock-user-owner', 'owner', 'owner@example.com', NULL, 10000); INSERT INTO mock_users VALUES ('mock-user-alice', 'alice', 'alice@example.com', NULL, 20001); INSERT INTO mock_users VALUES ('mock-user-bob', 'bob', 'bob@example.com', NULL, 20002); INSERT INTO organizations VALUES ('org-10000', 10000, 'Test', '', 'mock-user-owner', 'now', 'now'); INSERT INTO organization_members VALUES ('owner-member', 'org-10000', 'mock-user-owner', 'owner', 'now'); INSERT INTO workspace_knowledge_bases VALUES ('kb-10000', 10000, 'Test', 'now', 'now');",
  );
};

describe("server domain", () => {
  it("requires configured Weknora credentials", async () => {
    delete process.env.WEKNORA_BASE_URL;
    delete process.env.WEKNORA_EMAIL;
    delete process.env.WEKNORA_PASSWORD;
    await expect(getConfiguredWeKnoraService()).rejects.toThrow(
      "WEKNORA_BASE_URL, WEKNORA_EMAIL, and WEKNORA_PASSWORD must be configured",
    );
  });
  it("enumerates file knowledge records in knowledge-base and page order", async () => {
    const knowledgeBases = vi.fn().mockResolvedValue([
      { id: "kb-a", name: "Alpha" },
      { id: "kb-b", name: "Beta" },
    ]);
    const list = vi
      .fn()
      .mockResolvedValueOnce({
        data: [
          {
            id: "file-a",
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
        data: [{ id: "file-a", type: "file", title: "Duplicate" }],
        total: 101,
        page: 2,
        pageSize: 100,
      })
      .mockResolvedValueOnce({
        data: [
          {
            id: "file-b",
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
      data: [{ id: "file-a", type: "file", title: "Duplicate" }],
      total: 101,
      page: 2,
      pageSize: 100,
    });
    list.mockResolvedValueOnce({
      data: [
        {
          id: "file-b",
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
    const service = createWeKnoraService({
      knowledgeBases: { list: knowledgeBases },
      knowledge: { list },
    } as never);

    await expect(service.listKnowledgeCatalog()).resolves.toEqual({
      knowledgeBases: [
        { id: "kb-a", name: "Alpha" },
        { id: "kb-b", name: "Beta" },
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
    const service = createWeKnoraService({
      knowledgeBases: { list: knowledgeBases },
      knowledge: { list },
    } as never);

    await expect(service.listKnowledgeFiles()).resolves.toEqual([]);
    await expect(service.listKnowledgeCatalog()).resolves.toEqual({
      knowledgeBases: [],
      files: [],
    });
    expect(list).not.toHaveBeenCalled();
  });
  it("rejects knowledge pagination that makes no progress", async () => {
    const list = vi.fn().mockResolvedValue({ data: [], total: 101, page: 1, pageSize: 100 });
    const service = createWeKnoraService({
      knowledgeBases: { list: vi.fn().mockResolvedValue([{ id: "kb", name: "Knowledge Base" }]) },
      knowledge: { list },
    } as never);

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
      client: {
        knowledge: {
          get: vi
            .fn()
            .mockResolvedValue({ id: "knowledge-1", title: "Document", file_name: "doc.md" }),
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
            'Lead-in\n![complete](/api/documents/knowledge-1/images?file_path=local%3A%2F%2Ftenant%2Fexports%2Fcomplete.png)\n![suffix](/api/documents/knowledge-1/images?file_path=local%3A%2F%2Ftenant%2Fexports%2Fsuffix.png)\n![reference](/api/documents/knowledge-1/images?file_path=local%3A%2F%2Ftenant%2Fexports%2Freference.png "figure")\n\n',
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
      client: {
        knowledge: {
          get: vi.fn().mockResolvedValue({ id: "knowledge-1", title: "Document" }),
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
    const get = vi.fn().mockResolvedValue({ id: "knowledge-1", title: "Document" });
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
        getDocument("knowledge-1", { client: { knowledge: { get, getArtifact } } } as never),
      ).resolves.toMatchObject({ sections: [{ markdown: "Text\n" }] });
    }
  });
  it("rejects missing, empty, and mismatched Markdown artifacts", async () => {
    const get = vi.fn().mockResolvedValue({ id: "knowledge-1", title: "Document" });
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
        getDocument("knowledge-1", { client: { knowledge: { get, getArtifact } } } as never),
      ).rejects.toThrow();
    }
  });
  it("retrieves only exact text chunks from completed enabled knowledge", async () => {
    const markdown = "# Heading\nUnique evidence.\nRepeated\n# Other\nRepeated";
    const search = vi.fn().mockResolvedValue([
      { id: "chunk-1", knowledge_id: "knowledge-1", score: 0.9 },
      { id: "summary", knowledge_id: "knowledge-1", score: 0.8 },
      { id: "outside", knowledge_id: "other", score: 0.7 },
    ]);
    const service = {
      listKnowledgeFiles: vi.fn().mockResolvedValue([
        {
          id: "knowledge-1",
          knowledgeBaseId: "kb-1",
          parseStatus: "completed",
          enableStatus: "enabled",
        },
        {
          id: "disabled",
          knowledgeBaseId: "kb-1",
          parseStatus: "completed",
          enableStatus: "disabled",
        },
      ]),
      client: {
        search: { knowledge: search },
        knowledge: {
          get: vi.fn().mockResolvedValue({ id: "knowledge-1", title: "Document" }),
          getArtifact: vi.fn((_: string, type: string) =>
            Promise.resolve({
              knowledge_id: "knowledge-1",
              content: type === "markdown" ? markdown : "{}",
            }),
          ),
          getChunk: vi.fn((id: string) =>
            Promise.resolve(
              id === "chunk-1"
                ? {
                    content: "Unique evidence.",
                    start_at: 10,
                    end_at: 26,
                  }
                : { content: "summary", start_at: 0, end_at: 0 },
            ),
          ),
        },
      },
    };
    await expect(retrieve("question", 6, service as never)).resolves.toEqual([
      {
        documentId: "knowledge-1",
        sectionId: "knowledge-1-0",
        text: "Unique evidence.",
        start: 10,
        end: 26,
        score: 0.9,
      },
    ]);
    expect(search).toHaveBeenCalledWith({ query: "question", knowledge_ids: ["knowledge-1"] });
  });
  it("preserves positional holes while resolving stateless references", async () => {
    const markdown = "# Heading\nUnique evidence.\nRepeated\n# Other\nRepeated";
    const service = {
      client: {
        knowledge: {
          get: vi.fn().mockResolvedValue({ id: "knowledge-1", title: "Document" }),
          getArtifact: vi.fn((_: string, type: string) =>
            Promise.resolve({
              knowledge_id: "knowledge-1",
              content: type === "markdown" ? markdown : "{}",
            }),
          ),
          getChunk: vi.fn((id: string) => {
            if (id === "missing") return Promise.reject(new Error("missing chunk"));
            return Promise.resolve(
              id === "chunk-1"
                ? { content: "Unique evidence.", start_at: 10, end_at: 26 }
                : { content: "Repeated", start_at: 27, end_at: 35 },
            );
          }),
        },
      },
    };
    const results = [
      { id: "outside", knowledge_id: "other", score: 1 },
      { id: "chunk-2", knowledge_id: "knowledge-1", score: 0.9 },
      { id: "missing", knowledge_id: "knowledge-1", score: 0.8 },
      { id: "chunk-1", knowledge_id: "knowledge-1", score: 0.7 },
    ] as never;

    await expect(
      resolveRetrievedChunks(results, new Set(["knowledge-1"]), service as never),
    ).resolves.toEqual([
      undefined,
      {
        documentId: "knowledge-1",
        sectionId: "knowledge-1-0",
        text: "Repeated",
        start: 27,
        end: 35,
        score: 0.9,
      },
      undefined,
      {
        documentId: "knowledge-1",
        sectionId: "knowledge-1-0",
        text: "Unique evidence.",
        start: 10,
        end: 26,
        score: 0.7,
      },
    ]);
  });
  it("persists session lifecycle and cascades messages", () => {
    useDatabase();
    const service = new SessionService();
    const created = service.create(10000, "A", "blank");
    service.addMessage(created.id, "user", [{ type: "text", text: "Hi" }], []);
    expect(service.rename(created.id, "B").title).toBe("B");
    service.delete(created.id);
    expect(() => service.get(created.id)).toThrow(`Session not found: ${created.id}`);
  });
  it("persists users before Weknora configuration errors", async () => {
    useDatabase();
    const sessions = new SessionService();
    const session = sessions.create(10000, "A", "blank");
    const events = [];
    for await (const event of new ChatService(sessions).streamAnswer(
      session.id,
      "What is ZooKeeper?",
    ))
      events.push(event);
    expect(events.map((event) => event.name)).toEqual(["start", "error"]);
    expect(events[1].data.code).toBe("configuration_error");
    expect(sessions.get(session.id).messages.map((item) => item.role)).toEqual(["user"]);
  });
  it("does not call stateless chat when no enabled knowledge exists", async () => {
    useDatabase();
    const sessions = new SessionService();
    const session = sessions.create(10000, "A", "blank");
    const stateless = vi.fn();
    const service = {
      listKnowledgeFiles: vi.fn().mockResolvedValue([]),
      client: { chat: { stateless } },
    };
    const events = [];
    for await (const event of new ChatService(sessions, service as never).streamAnswer(
      session.id,
      "unknown",
    ))
      events.push(event);
    expect(events).toMatchObject([
      { name: "start" },
      {
        name: "error",
        data: { code: "no_retrieval_results", detail: "未检索到可引用的相关资料。" },
      },
    ]);
    expect(stateless).not.toHaveBeenCalled();
    expect(sessions.get(session.id).messages.map((item) => item.role)).toEqual(["user"]);
  });
  it("rejects an empty stateless final answer without persisting an assistant", async () => {
    useDatabase();
    const sessions = new SessionService();
    const session = sessions.create(10000, "A", "blank");
    const service = {
      listKnowledgeFiles: vi
        .fn()
        .mockResolvedValue([
          { id: "zookeeper", parseStatus: "completed", enableStatus: "enabled" },
        ]),
      client: {
        knowledge: {
          get: vi.fn().mockResolvedValue({ id: "zookeeper", title: "ZooKeeper" }),
          getArtifact: vi.fn().mockResolvedValue(undefined),
          getChunk: vi.fn(),
        },
        chat: {
          stateless: vi.fn().mockResolvedValue({
            requestId: "req",
            async *[Symbol.asyncIterator]() {
              yield { type: "agent_query", data: { request_id: "req", query: "ZooKeeper" } };
              yield { type: "final_answer", data: { content: "", done: true, references: [] } };
            },
            stop: vi.fn().mockResolvedValue(undefined),
          }),
        },
      },
    };
    const events = [];
    for await (const event of new ChatService(sessions, service as never).streamAnswer(
      session.id,
      "ZooKeeper",
    ))
      events.push(event);
    expect(events.at(-1)).toMatchObject({
      name: "error",
      data: { code: "empty_answer", detail: "回答服务未返回内容，请重试。" },
    });
    expect(sessions.get(session.id).messages.map((item) => item.role)).toEqual(["user"]);
  });
  it("persists a citation-free final answer when references are omitted", async () => {
    useDatabase();
    const sessions = new SessionService();
    const session = sessions.create(10000, "A", "blank");
    const service = {
      listKnowledgeFiles: vi
        .fn()
        .mockResolvedValue([
          { id: "zookeeper", parseStatus: "completed", enableStatus: "enabled" },
        ]),
      client: {
        knowledge: {
          get: vi.fn(),
          getArtifact: vi.fn(),
          getChunk: vi.fn(),
        },
        chat: {
          stateless: vi.fn().mockResolvedValue({
            requestId: "req",
            async *[Symbol.asyncIterator]() {
              yield { type: "agent_query", data: { request_id: "req", query: "ZooKeeper" } };
              yield {
                type: "final_answer",
                data: { content: "No relevant evidence was found.", done: true },
              };
            },
            stop: vi.fn().mockResolvedValue(undefined),
          }),
        },
      },
    };
    const events = [];
    for await (const event of new ChatService(sessions, service as never).streamAnswer(
      session.id,
      "ZooKeeper",
    ))
      events.push(event);
    expect(events.at(-1)).toMatchObject({
      name: "complete",
      data: {
        parts: [{ type: "text", text: "No relevant evidence was found." }],
        references: [],
      },
    });
    expect(sessions.get(session.id).messages.at(-1)).toMatchObject({
      role: "assistant",
      parts: [{ type: "text", text: "No relevant evidence was found." }],
      references: [],
    });
  });
  it("keeps only citations that resolve to a specific sentence", () => {
    const chunks = [
      {
        documentId: "zookeeper",
        sectionId: "zookeeper-abstract",
        text: "ZooKeeper coordinates systems.",
        start: 12,
        end: 42,
        score: 1,
      },
    ];
    const parsed = new ChatService().parseAnswer(
      'The literal text [1] is not a citation. ZooKeeper coordinates systems.<cite id="1"/>',
      chunks,
    );
    expect(parsed.parts).toEqual([
      { type: "text", text: "The literal text [1] is not a citation. " },
      {
        type: "claim",
        text: "ZooKeeper coordinates systems.",
        reference_ids: [parsed.references[0]?.id],
      },
    ]);
    const mixed = new ChatService().parseAnswer(
      'ZooKeeper coordinates systems.<cite id="1"/><cite id="2"/>',
      chunks,
    );
    expect(mixed.parts).toEqual([
      {
        type: "claim",
        text: "ZooKeeper coordinates systems.",
        reference_ids: [mixed.references[0]?.id],
      },
    ]);
    expect(mixed.references).toHaveLength(1);
    expect(new ChatService().parseAnswer('Wrong<cite id="0"/>', chunks)).toEqual({
      parts: [{ type: "text", text: "Wrong" }],
      references: [],
    });
    expect(new ChatService().parseAnswer('Wrong<cite id="2"/>', chunks)).toEqual({
      parts: [{ type: "text", text: "Wrong" }],
      references: [],
    });
    expect(new ChatService().parseAnswer('Wrong<cite id="1">', chunks)).toEqual({
      parts: [{ type: "text", text: "Wrong" }],
      references: [],
    });
  });
  it("splits cited answers by sentence and retains every citation on its claim", () => {
    const chunks = [
      {
        documentId: "zookeeper",
        sectionId: "zookeeper-abstract",
        text: "First evidence.",
        start: 10,
        end: 25,
        score: 1,
      },
      {
        documentId: "zookeeper",
        sectionId: "zookeeper-results",
        text: "Second evidence.",
        start: 30,
        end: 46,
        score: 0.9,
      },
    ];
    const parsed = new ChatService().parseAnswer(
      'Context only. Supported sentence.<cite id="1"/><cite id="2"/>',
      chunks,
    );
    expect(parsed.parts).toEqual([
      { type: "text", text: "Context only. " },
      {
        type: "claim",
        text: "Supported sentence.",
        reference_ids: parsed.references.map((reference) => reference.id),
      },
    ]);
    expect(parsed.references.map((reference) => reference.ordinal)).toEqual([1, 2]);
  });
  it("restores terminal references only when they map to an unambiguous sentence", () => {
    const chunks = [
      {
        documentId: "zookeeper",
        sectionId: "zookeeper-abstract",
        text: "First evidence with OCR noise.",
        start: 10,
        end: 40,
        score: 1,
      },
      undefined,
      {
        documentId: "zookeeper",
        sectionId: "zookeeper-results",
        text: "Third evidence with OCR noise.",
        start: 45,
        end: 75,
        score: 0.8,
      },
    ];
    const author = new ChatService().parseAnswer(
      "根据检索到的信息，ZooKeeper 的作者是 Patrick Hunt、Mahadev Konar、Flavio P. Junqueira 和 Benjamin Reed。",
      chunks,
    );
    expect(author.parts).toEqual([
      {
        type: "claim",
        text: "根据检索到的信息，ZooKeeper 的作者是 Patrick Hunt、Mahadev Konar、Flavio P. Junqueira 和 Benjamin Reed。",
        reference_ids: author.references.map((reference) => reference.id),
      },
    ]);
    expect(author.references.map((reference) => reference.ordinal)).toEqual([1, 3]);

    expect(
      new ChatService().parseAnswer(
        "First unsupported sentence. Second unsupported sentence.",
        chunks,
      ),
    ).toEqual({
      parts: [{ type: "text", text: "First unsupported sentence. Second unsupported sentence." }],
      references: [],
    });
  });
  it("streams stateless deltas and maps terminal references positionally", async () => {
    useDatabase();
    const sessions = new SessionService();
    const session = sessions.create(10000, "A", "blank");
    sessions.addMessage(session.id, "assistant", [{ type: "text", text: "Earlier answer" }], []);
    const markdown = "# Abstract\nZooKeeper coordinates systems.";
    const sourceContent = "ZooKeeper coordinates systems.";
    const sourceStart = markdown.indexOf(sourceContent);
    const reference = (id: string): SearchResult =>
      ({
        id,
        content: sourceContent,
        knowledge_id: "zookeeper",
        score: 1,
      }) as SearchResult;
    const events: StatelessChatEvent[] = [
      { type: "agent_query", data: { request_id: "req-1", query: "ZooKeeper" } },
      { type: "answer", data: { delta: "ZooKeeper coordinates systems." } },
      {
        type: "final_answer",
        data: {
          content: 'ZooKeeper coordinates systems.<cite id="2"/>',
          done: true,
          references: [reference("missing"), reference("chunk-1")],
        },
      },
      {
        type: "complete",
        data: {
          request_id: "req-1",
          model_id: "model",
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          elapsed_ms: 1,
        },
      },
    ];
    let capturedInput: StatelessChatInput | undefined;
    const stop = vi.fn().mockResolvedValue(undefined);
    const service = {
      listKnowledgeFiles: vi.fn().mockResolvedValue([
        {
          id: "zookeeper",
          knowledgeBaseId: "kb-zookeeper",
          parseStatus: "completed",
          enableStatus: "enabled",
        },
        {
          id: "disabled",
          knowledgeBaseId: "kb-zookeeper",
          parseStatus: "completed",
          enableStatus: "disabled",
        },
      ]),
      client: {
        knowledge: {
          get: vi.fn().mockResolvedValue({ id: "zookeeper", title: "ZooKeeper" }),
          getArtifact: vi.fn((_: string, type: string) =>
            Promise.resolve(
              type === "markdown" ? { knowledge_id: "zookeeper", content: markdown } : undefined,
            ),
          ),
          getChunk: vi.fn((id: string) =>
            id === "missing"
              ? Promise.reject(new Error("chunk unavailable"))
              : Promise.resolve({
                  content: sourceContent,
                  start_at: sourceStart,
                  end_at: sourceStart + sourceContent.length,
                }),
          ),
        },
        chat: {
          stateless: vi.fn(
            async (input: StatelessChatInput, options?: { signal?: AbortSignal }) => {
              capturedInput = input;
              expect(options?.signal).toBeUndefined();
              return {
                requestId: "req-1",
                async *[Symbol.asyncIterator]() {
                  yield* events;
                },
                stop,
              };
            },
          ),
        },
      },
    };
    const output = [];
    for await (const event of new ChatService(sessions, service as never).streamAnswer(
      session.id,
      "ZooKeeper",
    ))
      output.push(event);
    expect(capturedInput).toEqual({
      query: "ZooKeeper",
      knowledge_base_ids: ["kb-zookeeper"],
      knowledge_ids: ["zookeeper"],
      history: [{ role: "assistant", content: "Earlier answer" }],
      system_prompt:
        'Every factual sentence must end with one or more exact <cite id="N"/> tags. N is the 1-based position in final_answer.references. No other cite syntax is allowed. When retrieval is insufficient, say so without inventing a citation.',
    });
    expect(output.map((event) => event.name)).toEqual(["start", "title", "delta", "complete"]);
    expect(output.find((event) => event.name === "title")?.data.title).toBe("ZooKeeper");
    expect(output.find((event) => event.name === "delta")?.data.text).toBe(
      "ZooKeeper coordinates systems.",
    );
    const saved = sessions.get(session.id).messages.at(-1);
    expect(saved?.role).toBe("assistant");
    expect(saved?.parts).toEqual([
      {
        type: "claim",
        text: "ZooKeeper coordinates systems.",
        reference_ids: [expect.any(String)],
      },
    ]);
    expect(saved?.references[0]).toMatchObject({
      ordinal: 2,
      document_id: "zookeeper",
      section_id: "zookeeper-0",
      evidence: { start: 11, end: 41, text: sourceContent },
    });
    expect(
      markdown.slice(saved?.references[0]?.evidence.start, saved?.references[0]?.evidence.end),
    ).toBe(sourceContent);
    expect(stop).not.toHaveBeenCalled();
  });
  it("maps stateless in-stream failures to provider errors", async () => {
    useDatabase();
    const sessions = new SessionService();
    const session = sessions.create(10000, "A", "blank");
    const service = {
      listKnowledgeFiles: vi
        .fn()
        .mockResolvedValue([
          { id: "zookeeper", parseStatus: "completed", enableStatus: "enabled" },
        ]),
      client: {
        chat: {
          stateless: vi.fn().mockResolvedValue({
            requestId: "req",
            async *[Symbol.asyncIterator]() {
              yield { type: "agent_query", data: { request_id: "req", query: "ZooKeeper" } };
              yield {
                type: "error",
                data: { code: "upstream", message: "upstream failed", request_id: "req" },
              };
            },
            stop: vi.fn().mockResolvedValue(undefined),
          }),
        },
      },
    };
    const output = [];
    for await (const event of new ChatService(sessions, service as never).streamAnswer(
      session.id,
      "ZooKeeper",
    ))
      output.push(event);
    expect(output.at(-1)).toMatchObject({
      name: "error",
      data: { code: "provider_error", detail: "Weknora stateless chat failed: upstream failed" },
    });
    expect(sessions.get(session.id).messages.map((item) => item.role)).toEqual(["user"]);
  });
  it("stops a stateless request once after aborting after agent_query", async () => {
    useDatabase();
    const sessions = new SessionService();
    const session = sessions.create(10000, "A", "blank");
    const controller = new AbortController();
    const stop = vi.fn().mockRejectedValue(new Error("stop unavailable"));
    const service = {
      listKnowledgeFiles: vi
        .fn()
        .mockResolvedValue([
          { id: "zookeeper", parseStatus: "completed", enableStatus: "enabled" },
        ]),
      client: {
        chat: {
          stateless: vi.fn().mockResolvedValue({
            requestId: "req",
            async *[Symbol.asyncIterator]() {
              yield { type: "agent_query", data: { request_id: "req", query: "ZooKeeper" } };
              controller.abort();
              yield { type: "answer", data: { delta: "ignored" } };
            },
            stop,
          }),
        },
      },
    };
    const output = [];
    for await (const event of new ChatService(sessions, service as never).streamAnswer(
      session.id,
      "ZooKeeper",
      controller.signal,
    ))
      output.push(event);
    expect(stop).toHaveBeenCalledOnce();
    expect(output.map((event) => event.name)).toEqual(["start", "title"]);
    expect(sessions.get(session.id).messages.map((item) => item.role)).toEqual(["user"]);
  });
  it("migrates legacy sessions and messages with enforced foreign keys", () => {
    path = `/tmp/sjtu-migration-${crypto.randomUUID()}.db`;
    const sqlite = new Database(path);
    sqlite.pragma("foreign_keys = ON");
    sqlite.exec(readFileSync("drizzle/0000_young_donald_blake.sql", "utf8"));
    sqlite.exec(
      "INSERT INTO chat_sessions VALUES ('legacy-session', 'Legacy', 'blank', '2025-01-01T00:00:00.000Z', '2025-01-02T00:00:00.000Z'); INSERT INTO chat_messages VALUES ('legacy-message', 'legacy-session', 'user', '[{\"type\":\"text\",\"text\":\"preserved\"}]', '[]', '2025-01-01T00:01:00.000Z');",
    );
    for (const migration of [
      "0001_motionless_red_hulk.sql",
      "0002_awesome_captain_cross.sql",
      "0003_workspace_tenant_mock.sql",
    ])
      for (const statement of readFileSync(`drizzle/${migration}`, "utf8").split(
        "--> statement-breakpoint",
      ))
        sqlite.exec(statement);
    expect(
      sqlite.prepare("SELECT * FROM chat_sessions WHERE id = 'legacy-session'").get(),
    ).toMatchObject({
      id: "legacy-session",
      workspace_id: 10000,
      created_at: "2025-01-01T00:00:00.000Z",
      updated_at: "2025-01-02T00:00:00.000Z",
    });
    expect(
      sqlite
        .prepare("SELECT auto_title_pending FROM chat_sessions WHERE id = 'legacy-session'")
        .get(),
    ).toEqual({ auto_title_pending: 0 });
    expect(
      sqlite.prepare("SELECT * FROM chat_messages WHERE id = 'legacy-message'").get(),
    ).toMatchObject({
      id: "legacy-message",
      session_id: "legacy-session",
      parts_json: '[{"type":"text","text":"preserved"}]',
    });
    expect(sqlite.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(sqlite.prepare("SELECT id, tenant_id FROM organizations").get()).toEqual({
      id: "org-10000",
      tenant_id: 10000,
    });
    sqlite.close();
  });
  it("forks ordered messages independently and rolls back a failed copy", () => {
    useDatabase();
    const sessions = new SessionService();
    const source = sessions.create(10000, "Original", "blank");
    sessions.addMessage(source.id, "user", [{ type: "text", text: "first" }], []);
    sessions.addMessage(source.id, "assistant", [{ type: "text", text: "second" }], []);
    const fork = sessions.fork(source.id);
    expect(fork).toMatchObject({
      workspace_id: source.workspace_id,
      workflow_id: "blank",
      title: "Fork · Original",
    });
    expect(fork.messages.map((item) => item.parts)).toEqual(
      sessions.get(source.id).messages.map((item) => item.parts),
    );
    expect(fork.messages.map((item) => item.id)).not.toEqual(
      sessions.get(source.id).messages.map((item) => item.id),
    );
    sessions.addMessage(fork.id, "user", [{ type: "text", text: "fork only" }], []);
    expect(sessions.get(source.id).message_count).toBe(2);
    const { sqlite } = getDatabase();
    sqlite.exec(
      `CREATE TRIGGER reject_fork_copy BEFORE INSERT ON chat_messages WHEN NEW.session_id != '${source.id}' BEGIN SELECT RAISE(ABORT, 'copy failed'); END;`,
    );
    expect(() => sessions.fork(source.id)).toThrow("copy failed");
    expect(sessions.list(Number(source.workspace_id))).toHaveLength(2);
  });
  it("isolates cards, validates complete reorderings, and cascades workspace deletion", () => {
    useDatabase();
    const workspaces = new WorkspaceService();
    const cards = new CardService();
    const sessions = new SessionService();
    const first = 10000;
    const second = workspaces.create("Second").id;
    const a = cards.create(first, "A");
    const b = cards.create(first, "B");
    const foreign = cards.create(second, "Foreign");
    expect(cards.list(second).map((item) => item.id)).toEqual([foreign.id]);
    expect(() => cards.reorder(first, [b.id])).toThrow("Invalid card order");
    expect(() => cards.reorder(first, [a.id, foreign.id])).toThrow("Invalid card order");
    expect(cards.list(first).map((item) => item.id)).toEqual([a.id, b.id]);
    expect(cards.reorder(first, [b.id, a.id]).map((item) => item.id)).toEqual([b.id, a.id]);
    sessions.create(first, "Cascade", "blank");
    workspaces.delete(first);
    const { sqlite } = getDatabase();
    expect(sqlite.prepare("SELECT count(*) AS count FROM chat_sessions").get()).toEqual({
      count: 0,
    });
    expect(sqlite.prepare("SELECT count(*) AS count FROM workspace_cards").get()).toEqual({
      count: 1,
    });
    expect(() => workspaces.delete(second)).toThrow("Cannot delete the last workspace");
  });
  it("creates tenant collaboration data and cascades every dependent record", () => {
    useDatabase();
    const workspaces = new WorkspaceService();
    const tenant = workspaces.create("Tenant", "Description", "mock-user-owner");
    expect(tenant).toMatchObject({
      id: expect.any(Number),
      status: "active",
      description: "Description",
    });
    const { sqlite } = getDatabase();
    expect(
      sqlite.prepare("SELECT id FROM organizations WHERE tenant_id = ?").get(tenant.id),
    ).toEqual({ id: `org-${tenant.id}` });
    expect(
      sqlite.prepare("SELECT id FROM workspace_knowledge_bases WHERE tenant_id = ?").get(tenant.id),
    ).toEqual({ id: `kb-${tenant.id}` });
    workspaces.delete(tenant.id, "mock-user-owner");
    expect(
      sqlite
        .prepare("SELECT count(*) AS count FROM organizations WHERE tenant_id = ?")
        .get(tenant.id),
    ).toEqual({ count: 0 });
    expect(
      sqlite
        .prepare("SELECT count(*) AS count FROM workspace_knowledge_bases WHERE tenant_id = ?")
        .get(tenant.id),
    ).toEqual({ count: 0 });
  });
});
