import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CardService } from "./cards/service";
import { ChatService } from "./chat/service";
import { closeDatabase, getDatabase } from "./db/client";
import { SessionService } from "./sessions/service";

const execFile = promisify(execFileCallback);
const DATABASE_URL = process.env.TEST_DATABASE_URL;
if (!DATABASE_URL) throw new Error("TEST_DATABASE_URL is required");
process.env.DATABASE_URL = DATABASE_URL;

const applicationTables = [
  "chat_retrieval_snapshots",
  "chat_turns",
  "chat_messages",
  "chat_session_bootstraps",
  "workspace_cards",
  "chat_sessions",
  "app_oauth_transactions",
  "app_auth_sessions",
] as const;

const cleanupDatabase = async (): Promise<void> => {
  process.env.DATABASE_URL = DATABASE_URL;
  const { pool } = getDatabase();
  for (const table of applicationTables) await pool.query(`DELETE FROM ${table}`);
};

afterEach(async () => {
  await cleanupDatabase();
  await closeDatabase();
});

const useDatabase = async (): Promise<void> => {
  process.env.DATABASE_URL = DATABASE_URL;
  await cleanupDatabase();
};

describe("server database domain", () => {
  it("returns invalid scope before invoking the answer generator", async () => {
    await useDatabase();
    const sessions = new SessionService();
    const session = await sessions.create(10000, "user-1", "A", "blank");
    const generator = { stream: vi.fn() };
    const searchMock = vi.fn();
    const service = {
      workspaceId: 10000,
      listKnowledgeCatalog: vi.fn().mockResolvedValue({ knowledgeBases: [], files: [] }),
      client: { search: { retrieve: searchMock } },
    };
    const turn = await sessions.beginTurn(session.id, "user-1", 10000, "turn-1", "question");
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
      data: { code: "invalid_knowledge_scope", message: "所选知识范围无效，请重新选择后重试。" },
    });
    expect(searchMock).not.toHaveBeenCalled();
    expect(generator.stream).not.toHaveBeenCalled();
  });

  it("answers without retrieval for an explicit empty scope", async () => {
    await useDatabase();
    const sessions = new SessionService();
    const session = await sessions.create(10000, "user-1", "A", "blank");
    const listKnowledgeCatalog = vi.fn();
    const retrieveMock = vi.fn();
    const generator = {
      stream: vi.fn(async function* () {
        yield "General answer.";
      }),
    };
    const turn = await sessions.beginTurn(session.id, "user-1", 10000, "turn-2", "hello");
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
    await useDatabase();
    const sessions = new SessionService();
    const session = await sessions.create(10000, "user-1", "A", "blank");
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
    const turn = await sessions.beginTurn(session.id, "user-1", 10000, "turn-1", "question");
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

  it("atomically persists citation integrity and every retrieval snapshot", async () => {
    await useDatabase();
    const sessions = new SessionService();
    const session = await sessions.create(10000, "user-1", "Audit", "blank");
    const turn = await sessions.beginTurn(session.id, "user-1", 10000, "audit-turn", "question");
    const diagnostics = {
      malformedTagCount: 0,
      unknownIdCount: 1,
      duplicateIdCount: 0,
      unboundTagCount: 0,
      missingCitationCount: 0,
    };
    const references = [
      {
        version: 2 as const,
        id: "reference-1",
        fingerprint: "fingerprint-1",
        kind: "sentence" as const,
        snapshot: { text: "evidence", raw: "evidence" },
        memberships: [],
        spans: [
          {
            documentId: "knowledge-1",
            sectionId: "section-1",
            chunkId: "chunk-1",
            parseAttempt: 1,
            revision: { markdownSha256: "sha", imageManifestSha256: null, mappingSchemaVersion: 2 },
            source: { start: 0, end: 8, text: "evidence" },
            rendered: { start: 0, end: 8, text: "evidence" },
          },
        ],
      },
    ];
    const assistant = await sessions.completeTurn(
      turn.turnId,
      [{ type: "text", text: "answer" }],
      references,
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

    const persisted = (await sessions.get(session.id, "user-1")).messages.items.at(-1);
    expect(persisted).toMatchObject({
      id: assistant.id,
      citation_status: "degraded",
      citation_diagnostics: diagnostics,
      references,
    });

    const { pool } = getDatabase();
    await pool.query("UPDATE chat_messages SET citation_diagnostics_json = $1 WHERE id = $2", [
      JSON.stringify({
        malformedTagCount: 0,
        unknownIdCount: 1,
        duplicateIdCount: 0,
        unboundTagCount: 0,
      }),
      assistant.id,
    ]);

    expect((await sessions.get(session.id, "user-1")).messages.items.at(-1)).toMatchObject({
      citation_diagnostics: { missingCitationCount: 0 },
    });

    const snapshots = await pool.query<{
      rank: number;
      result_id: string;
      knowledge_id: string;
      content: string;
    }>(
      "SELECT rank, result_id, knowledge_id, content FROM chat_retrieval_snapshots WHERE assistant_message_id = $1 ORDER BY rank",
      [assistant.id],
    );

    expect(snapshots.rows).toEqual([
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

  it("does not persist a late assistant after a turn is cancelled", async () => {
    await useDatabase();
    const sessions = new SessionService();
    const session = await sessions.create(10000, "user-1", "Cancelled", "blank");
    const turn = await sessions.beginTurn(session.id, "user-1", 10000, "cancel-turn", "question");

    expect(await sessions.terminateTurn(turn.turnId, "cancelled")).toBe(true);
    expect(
      await sessions.completeTurn(
        turn.turnId,
        [{ type: "text", text: "late answer" }],
        [],
        "complete",
        undefined,
        [],
      ),
    ).toBeNull();

    const detail = await sessions.get(session.id, "user-1");
    expect(detail.active_turn).toBeNull();
    expect(detail.messages.items).toHaveLength(1);
    expect(detail.messages.items[0]).toMatchObject({
      role: "user",
      turn_status: "cancelled",
    });
  });

  it("reclaims stale active turns while reading session details", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
      await useDatabase();
      const sessions = new SessionService();
      const session = await sessions.create(10000, "user-1", "Stale", "blank");
      const turn = await sessions.beginTurn(session.id, "user-1", 10000, "stale-turn", "question");
      vi.setSystemTime(new Date("2026-01-01T00:02:01.000Z"));

      const detail = await sessions.get(session.id, "user-1");

      expect(detail.active_turn).toBeNull();
      expect(await sessions.getTurn(session.id, "user-1", turn.turnId)).toMatchObject({
        status: "failed",
        errorCode: "TURN_STALE",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("initializes the session-management migration schema", async () => {
    await cleanupDatabase();

    await execFile(process.execPath, ["scripts/migrate-database.mjs"], {
      env: {
        ...process.env,
        DATABASE_URL,
        TEST_DATABASE_URL: DATABASE_URL,
      },
    });

    const { pool } = getDatabase();

    const tables = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name = ANY($1::text[])
       ORDER BY table_name`,
      [Array.from(applicationTables).sort()],
    );

    expect(tables.rows.map((row) => row.table_name)).toEqual([
      "app_auth_sessions",
      "app_oauth_transactions",
      "chat_messages",
      "chat_retrieval_snapshots",
      "chat_session_bootstraps",
      "chat_sessions",
      "chat_turns",
      "workspace_cards",
    ]);

    const columns = await pool.query<{
      table_name: string;
      column_name: string;
      data_type: string;
      is_nullable: string;
    }>(
      `SELECT table_name, column_name, data_type, is_nullable
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = ANY($1::text[])
         AND column_name = ANY($2::text[])
       ORDER BY table_name, ordinal_position`,
      [
        ["chat_sessions", "workspace_cards", "chat_messages", "app_auth_sessions"],
        ["workspace_id", "user_id", "auto_title_pending", "position", "parts_json", "auth_method"],
      ],
    );

    expect(columns.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table_name: "chat_sessions",
          column_name: "workspace_id",
          data_type: "integer",
          is_nullable: "NO",
        }),
        expect.objectContaining({
          table_name: "chat_sessions",
          column_name: "user_id",
          data_type: "text",
          is_nullable: "NO",
        }),
        expect.objectContaining({
          table_name: "chat_sessions",
          column_name: "auto_title_pending",
          data_type: "boolean",
          is_nullable: "NO",
        }),
        expect.objectContaining({
          table_name: "workspace_cards",
          column_name: "position",
          data_type: "integer",
          is_nullable: "NO",
        }),
        expect.objectContaining({
          table_name: "chat_messages",
          column_name: "parts_json",
          is_nullable: "NO",
        }),
        expect.objectContaining({
          table_name: "app_auth_sessions",
          column_name: "auth_method",
          data_type: "text",
          is_nullable: "NO",
        }),
      ]),
    );

    const indexes = await pool.query<{ tablename: string; indexname: string }>(
      `SELECT tablename, indexname
       FROM pg_indexes
       WHERE schemaname = 'public'
         AND tablename = ANY($1::text[])`,
      [["app_oauth_transactions", "app_auth_sessions", "chat_sessions", "workspace_cards"]],
    );

    expect(indexes.rows.map((row) => row.indexname)).toEqual(
      expect.arrayContaining([
        "ux_app_oauth_transactions_token_hash",
        "ix_app_oauth_transactions_expires_at",
        "ix_app_auth_sessions_idle_expires_at",
        "ix_app_auth_sessions_revoked_at",
      ]),
    );

    const foreignKeys = await pool.query<{
      table_name: string;
      column_name: string;
      foreign_table_name: string;
      foreign_column_name: string;
      delete_rule: string;
    }>(
      `SELECT
         tc.table_name,
         kcu.column_name,
         ccu.table_name AS foreign_table_name,
         ccu.column_name AS foreign_column_name,
         rc.delete_rule
       FROM information_schema.table_constraints AS tc
       JOIN information_schema.key_column_usage AS kcu
         ON tc.constraint_name = kcu.constraint_name
        AND tc.table_schema = kcu.table_schema
       JOIN information_schema.constraint_column_usage AS ccu
         ON ccu.constraint_name = tc.constraint_name
        AND ccu.table_schema = tc.table_schema
       JOIN information_schema.referential_constraints AS rc
         ON rc.constraint_name = tc.constraint_name
        AND rc.constraint_schema = tc.table_schema
       WHERE tc.constraint_type = 'FOREIGN KEY'
         AND tc.table_schema = 'public'`,
    );

    expect(foreignKeys.rows).toEqual(
      expect.arrayContaining([
        {
          table_name: "chat_messages",
          column_name: "session_id",
          foreign_table_name: "chat_sessions",
          foreign_column_name: "id",
          delete_rule: "CASCADE",
        },
      ]),
    );

    await pool.query(
      `INSERT INTO chat_sessions
         (id, workspace_id, user_id, title, workflow_id, auto_title_pending, created_at, updated_at)
       VALUES
         ($1, $2, $3, $4, $5, $6, $7, $7),
         ($8, $9, $10, $11, $12, $13, $7, $7)`,
      [
        "one",
        10000,
        "user-1",
        "One",
        "blank",
        false,
        new Date(),
        "two",
        10001,
        "user-2",
        "Two",
        "blank",
        false,
      ],
    );
    await pool.query(
      `INSERT INTO chat_messages
         (id, session_id, sequence, role, parts_json, references_json, created_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)`,
      ["message", "one", 1, "user", "[]", "[]", new Date()],
    );
    await pool.query(
      `INSERT INTO workspace_cards
         (id, workspace_id, user_id, content, position, created_at, updated_at,
          source_session_id, source_message_id)
       VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8),
              ($9, $10, $11, $12, $13, $6, $6, NULL, NULL)`,
      [
        "card-one",
        10000,
        "user-1",
        "One",
        0,
        new Date(),
        "one",
        "message",
        "card-two",
        10001,
        "user-2",
        "Two",
        0,
      ],
    );

    await expect(
      pool.query(
        `INSERT INTO workspace_cards
           (id, workspace_id, user_id, content, position, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $6)`,
        ["duplicate", 10000, "user-1", "Duplicate", 0, new Date()],
      ),
    ).rejects.toThrow();

    await pool.query("DELETE FROM chat_sessions WHERE id = $1", ["one"]);

    const messageCount = await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM chat_messages",
    );
    expect(messageCount.rows[0]).toEqual({ count: "0" });

    const preservedCard = await pool.query<{
      source_session_id: string;
      source_message_id: string;
    }>(
      `SELECT source_session_id, source_message_id
       FROM workspace_cards
       WHERE id = $1`,
      ["card-one"],
    );
    expect(preservedCard.rows[0]).toEqual({
      source_session_id: "one",
      source_message_id: "message",
    });

    const remainingCardCount = await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM workspace_cards WHERE workspace_id = $1",
      [10001],
    );
    expect(remainingCardCount.rows[0]).toEqual({ count: "1" });
  });

  it("forks at assistant and user messages with independent evidence and lineage", async () => {
    await useDatabase();
    const sessions = new SessionService();
    const source = await sessions.create(10000, "user-1", "Original", "blank");
    const first = await sessions.beginTurn(source.id, "user-1", 10000, "turn-1", "first question");
    const diagnostics = {
      malformedTagCount: 0,
      unknownIdCount: 1,
      duplicateIdCount: 0,
      unboundTagCount: 0,
      missingCitationCount: 0,
    };
    const reference = {
      version: 2 as const,
      id: "reference-1",
      fingerprint: "fingerprint-1",
      kind: "sentence" as const,
      snapshot: { text: "Evidence", raw: "Evidence" },
      memberships: [],
      spans: [
        {
          documentId: "document-1",
          sectionId: "section-1",
          chunkId: "chunk-1",
          parseAttempt: 1,
          revision: { markdownSha256: "sha", imageManifestSha256: null, mappingSchemaVersion: 2 },
          source: { start: 0, end: 8, text: "Evidence" },
          rendered: { start: 0, end: 8, text: "Evidence" },
        },
      ],
    };
    const firstAnswer = await sessions.completeTurn(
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

    const second = await sessions.beginTurn(source.id, "user-1", 10000, "turn-2", "revise me");
    await sessions.completeTurn(
      second.turnId,
      [{ type: "text", text: "later answer" }],
      [],
      "complete",
      undefined,
      [],
    );

    const assistantFork = await sessions.fork(source.id, "user-1", firstAnswer.id);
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
      (await sessions.get(source.id, "user-1")).messages.items.slice(0, 2).map((item) => item.id),
    );
    expect(assistantFork.messages.items.every((item) => item.turn_id === null)).toBe(true);
    expect(assistantFork.messages.items[1]).toMatchObject({
      references: [reference],
      citation_status: "degraded",
      citation_diagnostics: diagnostics,
    });

    const { pool } = getDatabase();
    const snapshot = await pool.query<{ content: string }>(
      "SELECT content FROM chat_retrieval_snapshots WHERE assistant_message_id = $1",
      [assistantFork.messages.items[1]?.id],
    );
    expect(snapshot.rows[0]).toEqual({ content: "retrieval evidence" });

    const forkSession = await pool.query<{
      source_session_id: string;
      source_message_id: string;
      auto_title_pending: boolean;
    }>(
      `SELECT source_session_id, source_message_id, auto_title_pending
       FROM chat_sessions
       WHERE id = $1`,
      [assistantFork.id],
    );
    expect(forkSession.rows[0]).toEqual({
      source_session_id: source.id,
      source_message_id: firstAnswer.id,
      auto_title_pending: true,
    });

    expect(
      await sessions.setGeneratedTitle(assistantFork.id, "user-1", "Generated branch title"),
    ).toMatchObject({ title: "Generated branch title" });
    expect(await sessions.isAutoTitlePending(assistantFork.id, "user-1")).toBe(false);

    const manuallyRenamedFork = await sessions.fork(source.id, "user-1", firstAnswer.id);
    await sessions.rename(manuallyRenamedFork.id, "user-1", "Manual branch title");
    expect(
      await sessions.setGeneratedTitle(manuallyRenamedFork.id, "user-1", "Generated title"),
    ).toBeNull();
    expect((await sessions.get(manuallyRenamedFork.id, "user-1")).title).toBe(
      "Manual branch title",
    );

    const userFork = await sessions.fork(source.id, "user-1", second.userMessage.id);
    expect(userFork.messages.items.map((item) => item.parts)).toEqual(
      assistantFork.messages.items.map((item) => item.parts),
    );
    const nested = await sessions.fork(
      assistantFork.id,
      "user-1",
      assistantFork.messages.items[1]!.id,
    );
    await sessions.delete(source.id, "user-1");
    expect((await sessions.get(assistantFork.id, "user-1")).message_count).toBe(2);

    const nestedSession = await pool.query<{
      source_session_id: string;
      source_message_id: string;
    }>(
      `SELECT source_session_id, source_message_id
       FROM chat_sessions
       WHERE id = $1`,
      [nested.id],
    );
    expect(nestedSession.rows[0]).toEqual({
      source_session_id: assistantFork.id,
      source_message_id: assistantFork.messages.items[1]?.id,
    });
  });

  it("rolls back every fork row when copying evidence fails", async () => {
    await useDatabase();
    const sessions = new SessionService();
    const source = await sessions.create(10000, "user-1", "Original", "blank");
    const message = await sessions.addMessage(
      source.id,
      "user-1",
      "assistant",
      [{ type: "text", text: "answer" }],
      [],
    );
    const { pool } = getDatabase();
    const constraintName = `reject_fork_copy_${crypto.randomUUID().replaceAll("-", "_")}`;

    await pool.query(
      `ALTER TABLE chat_messages
       ADD CONSTRAINT ${constraintName}
       CHECK (session_id = '${source.id}')`,
    );

    try {
      await expect(sessions.fork(source.id, "user-1", message.id)).rejects.toThrow();
      expect((await sessions.list(Number(source.workspace_id), "user-1", 100)).items).toHaveLength(
        1,
      );
    } finally {
      await pool.query(`ALTER TABLE chat_messages DROP CONSTRAINT ${constraintName}`);
    }
  });

  it("bootstraps once, paginates sessions, renames them, and enforces ownership", async () => {
    await useDatabase();
    const sessions = new SessionService();
    const first = await sessions.bootstrap(10000, "user-1");
    const repeated = await sessions.bootstrap(10000, "user-1");

    expect(first.created).toBe(true);
    expect(repeated).toMatchObject({ created: false, session: { id: first.session.id } });
    expect(await sessions.scope(first.session.id, "user-1")).toEqual({
      id: first.session.id,
      workspace_id: "10000",
    });

    const renamed = await sessions.rename(first.session.id, "user-1", "Renamed session");
    expect(renamed.title).toBe("Renamed session");
    await expect(sessions.get(first.session.id, "other-user")).rejects.toThrow("Session not found");

    await sessions.create(10000, "user-1", "Second", "blank");
    const page = await sessions.list(10000, "user-1", 1);
    expect(page.items).toHaveLength(1);
    expect(page.next_cursor).toBeTruthy();
    expect(
      (await sessions.list(10000, "user-1", 10, page.next_cursor ?? undefined)).items,
    ).toHaveLength(1);
    await expect(sessions.list(10000, "user-1", 10, "invalid")).rejects.toThrow("Invalid cursor");

    await sessions.delete(first.session.id, "user-1");
    await expect(sessions.get(first.session.id, "user-1")).rejects.toThrow("Session not found");
  });

  it("rejects ineligible targets and active source turns", async () => {
    await useDatabase();
    const sessions = new SessionService();
    const source = await sessions.create(10000, "user-1", "Active", "blank");
    const turn = await sessions.beginTurn(source.id, "user-1", 10000, "turn-key", "question");

    await expect(sessions.fork(source.id, "user-1", turn.userMessage.id)).rejects.toThrow(
      "Session busy",
    );
    await sessions.terminateTurn(turn.turnId, "failed", "provider_error");
    await expect(sessions.fork(source.id, "user-1", crypto.randomUUID())).rejects.toThrow(
      "Session not found",
    );

    const failedAssistant = await sessions.addMessage(
      source.id,
      "user-1",
      "assistant",
      [{ type: "text", text: "partial" }],
      [],
      turn.turnId,
    );
    await expect(sessions.fork(source.id, "user-1", failedAssistant.id)).rejects.toThrow(
      "Session not found",
    );
  });

  it("isolates Card collections and ordering by Workspace member", async () => {
    await useDatabase();
    const cards = new CardService();
    const aliceFirst = await cards.create(10000, "user-1", "Alice first");
    const aliceSecond = await cards.create(10000, "user-1", "Alice second");
    const bobFirst = await cards.create(10000, "user-2", "Bob first");
    const foreign = await cards.create(10001, "user-1", "Foreign");

    expect(
      (await cards.list(10000, "user-1")).map(({ id, position }) => ({ id, position })),
    ).toEqual([
      { id: aliceFirst.id, position: 0 },
      { id: aliceSecond.id, position: 1 },
    ]);
    expect(
      (await cards.list(10000, "user-2")).map(({ id, position }) => ({ id, position })),
    ).toEqual([{ id: bobFirst.id, position: 0 }]);
    await expect(cards.reorder(10000, "user-1", [aliceSecond.id])).rejects.toThrow(
      "Invalid card order",
    );
    await expect(cards.reorder(10000, "user-1", [aliceFirst.id, bobFirst.id])).rejects.toThrow(
      "Invalid card order",
    );
    expect(
      (await cards.reorder(10000, "user-1", [aliceSecond.id, aliceFirst.id])).map(
        (item) => item.id,
      ),
    ).toEqual([aliceSecond.id, aliceFirst.id]);
    expect((await cards.list(10001, "user-1")).map((item) => item.id)).toEqual([foreign.id]);
  });

  it("persists immutable card anchors and maps legacy nullable anchors", async () => {
    await useDatabase();
    const cards = new CardService();
    const sessions = new SessionService();
    const source = await sessions.create(10000, "user-1", "Source", "blank");
    const message = await sessions.addMessage(
      source.id,
      "user-1",
      "assistant",
      [{ type: "text", text: "selected" }],
      [],
    );
    const anchored = await cards.create(10000, "user-1", "Selected text", source.id, message.id);

    expect(await cards.list(10000, "user-1")).toEqual([
      expect.objectContaining({
        id: anchored.id,
        source_session_id: source.id,
        source_message_id: message.id,
      }),
    ]);

    const updated = await cards.update(10000, "user-1", anchored.id, "Rewritten text");
    expect(updated).toMatchObject({
      content: "Rewritten text",
      source_session_id: source.id,
      source_message_id: message.id,
    });
  });

  it("validates anchored sources and returns a bounded window containing the target", async () => {
    await useDatabase();
    const cards = new CardService();
    const sessions = new SessionService();
    const source = await sessions.create(10000, "user-1", "Source", "blank");
    const target = await sessions.addMessage(
      source.id,
      "user-1",
      "user",
      [{ type: "text", text: "target" }],
      [],
    );

    for (let index = 0; index < 55; index += 1)
      await sessions.addMessage(
        source.id,
        "user-1",
        "assistant",
        [{ type: "text", text: `later ${index}` }],
        [],
      );

    const other = await sessions.create(10000, "user-1", "Other", "blank");
    const otherMessage = await sessions.addMessage(
      other.id,
      "user-1",
      "user",
      [{ type: "text", text: "other" }],
      [],
    );
    const anchored = await cards.create(10000, "user-1", "Target", source.id, target.id);

    await expect(
      sessions.requireMessageSource({
        sessionId: source.id,
        messageId: otherMessage.id,
        userId: "user-1",
        workspaceId: 10000,
      }),
    ).rejects.toThrow("Card source unavailable");
    await expect(
      sessions.requireMessageSource({
        sessionId: source.id,
        messageId: target.id,
        userId: "user-2",
        workspaceId: 10000,
      }),
    ).rejects.toThrow("Card source unavailable");
    await expect(
      sessions.requireMessageSource({
        sessionId: source.id,
        messageId: target.id,
        userId: "user-1",
        workspaceId: 10001,
      }),
    ).rejects.toThrow("Card source unavailable");

    const result = await cards.source(10000, anchored.id, "user-1");
    expect(result.target_message_id).toBe(target.id);
    expect(result.session.messages.items).toHaveLength(50);
    expect(result.session.messages.items.map((item: { id: string }) => item.id)).toContain(
      target.id,
    );

    await expect(cards.source(10001, anchored.id, "user-1")).rejects.toThrow("Card not found");

    await sessions.delete(source.id, "user-1");
    expect(await cards.list(10000, "user-1")).toContainEqual(
      expect.objectContaining({ id: anchored.id }),
    );
    await expect(cards.source(10000, anchored.id, "user-1")).rejects.toThrow(
      "Card source unavailable",
    );
  });

  it("validates card updates without changing foreign workspace cards", async () => {
    await useDatabase();
    const cards = new CardService();
    const sourceSessionId = crypto.randomUUID();
    const sourceMessageId = crypto.randomUUID();
    const card = await cards.create(10000, "user-1", "Original", sourceSessionId, sourceMessageId);
    const boundaryContent = `${"a".repeat(4999)}\u{1F600}`;

    expect(
      Array.from((await cards.update(10000, "user-1", card.id, boundaryContent)).content),
    ).toHaveLength(5000);
    await expect(cards.update(10000, "user-1", card.id, "   ")).rejects.toThrow(
      "Invalid card content",
    );
    await expect(
      cards.update(10000, "user-1", card.id, `${"a".repeat(5000)}\u{1F600}`),
    ).rejects.toThrow("Invalid card content");
    await expect(cards.update(10001, "user-1", card.id, "Foreign rewrite")).rejects.toThrow(
      "Card not found",
    );
    await expect(cards.update(10000, "user-2", card.id, "Foreign rewrite")).rejects.toThrow(
      "Card not found",
    );

    expect((await cards.list(10000, "user-1"))[0]).toMatchObject({
      content: boundaryContent,
      source_session_id: sourceSessionId,
      source_message_id: sourceMessageId,
    });
  });

  it("deletes cards by workspace and compacts remaining positions", async () => {
    await useDatabase();
    const cards = new CardService();
    const first = await cards.create(
      10000,
      "user-1",
      "First",
      crypto.randomUUID(),
      crypto.randomUUID(),
    );
    const second = await cards.create(
      10000,
      "user-1",
      "Second",
      crypto.randomUUID(),
      crypto.randomUUID(),
    );
    const third = await cards.create(
      10000,
      "user-1",
      "Third",
      crypto.randomUUID(),
      crypto.randomUUID(),
    );

    await expect(cards.delete(10001, "user-1", second.id)).rejects.toThrow("Card not found");
    await expect(cards.delete(10000, "user-2", second.id)).rejects.toThrow("Card not found");
    await cards.delete(10000, "user-1", second.id);

    expect(
      (await cards.list(10000, "user-1")).map(({ id, position }) => ({ id, position })),
    ).toEqual([
      { id: first.id, position: 0 },
      { id: third.id, position: 1 },
    ]);
  });
});
