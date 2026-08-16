import { and, asc, count, desc, eq, lt, lte, or, sql } from "drizzle-orm";
import type {
  AnswerPart,
  ChatMessage,
  CitationDiagnostics,
  CitationIntegrityStatus,
  CursorPage,
  SessionDetail,
  SessionSummary,
  SourceReference,
  TurnStatus,
} from "@/shared/contracts";
import { CardSourceUnavailableError } from "../cards/errors";
import type { RawRetrievalSnapshot } from "../chat/retrieval";
import { getDatabase } from "../db/client";
import {
  chatMessages,
  chatRetrievalSnapshots,
  chatSessionBootstraps,
  chatSessions,
  chatTurns,
} from "../db/schema";

const now = (): string => new Date().toISOString();
const staleTurnThreshold = (): string => new Date(Date.now() - 2 * 60_000).toISOString();
const truncate = (value: string, length: number) => Array.from(value).slice(0, length).join("");
const normalizeCitationDiagnostics = (
  diagnostics: CitationDiagnostics | null,
): CitationDiagnostics | undefined =>
  diagnostics
    ? { ...diagnostics, missingCitationCount: diagnostics.missingCitationCount ?? 0 }
    : undefined;

export class SessionNotFoundError extends Error {
  constructor(id: string) {
    super(`Session not found: ${id}`);
    this.name = "SessionNotFoundError";
  }
}

export class SessionBusyError extends Error {
  constructor() {
    super("Session busy");
    this.name = "SessionBusyError";
  }
}

export class InvalidCursorError extends Error {
  constructor() {
    super("Invalid cursor");
    this.name = "InvalidCursorError";
  }
}

const notFound = (id: string): Error => new SessionNotFoundError(id);
const busy = (): Error => new SessionBusyError();

const encodeCursor = (updatedAt: string, id: string): string =>
  Buffer.from(JSON.stringify({ updated_at: updatedAt, id }), "utf8").toString("base64url");

const decodeCursor = (cursor: string): { updatedAt: string; id: string } => {
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (
      !value ||
      typeof value !== "object" ||
      !("updated_at" in value) ||
      !("id" in value) ||
      typeof value.updated_at !== "string" ||
      typeof value.id !== "string" ||
      !value.updated_at ||
      !value.id
    )
      throw new Error();
    return { updatedAt: value.updated_at, id: value.id };
  } catch {
    throw new InvalidCursorError();
  }
};

const message = (
  row: typeof chatMessages.$inferSelect,
  turnStatus: TurnStatus | null,
): ChatMessage => {
  const citationDiagnostics = normalizeCitationDiagnostics(row.citationDiagnosticsJson);
  return {
    id: row.id,
    sequence: row.sequence,
    role: row.role as ChatMessage["role"],
    parts: row.partsJson,
    references: row.referencesJson,
    citation_status: row.citationStatus,
    ...(citationDiagnostics ? { citation_diagnostics: citationDiagnostics } : {}),
    created_at: row.createdAt,
    turn_id: row.turnId,
    turn_status: turnStatus,
  };
};

export class SessionService {
  private async expireStaleTurns(sessionId: string): Promise<void> {
    const { db } = getDatabase();
    await db
      .update(chatTurns)
      .set({ status: "failed", errorCode: "TURN_STALE", updatedAt: now() })
      .where(
        and(
          eq(chatTurns.sessionId, sessionId),
          sql`${chatTurns.status} IN ('pending', 'streaming')`,
          lt(chatTurns.heartbeatAt, staleTurnThreshold()),
        ),
      );
  }

  private async owned(
    id: string,
    userId: string,
    workspaceId?: number,
  ): Promise<typeof chatSessions.$inferSelect> {
    const { db } = getDatabase();
    const scope =
      workspaceId === undefined
        ? and(eq(chatSessions.id, id), eq(chatSessions.userId, userId))
        : and(
            eq(chatSessions.id, id),
            eq(chatSessions.userId, userId),
            eq(chatSessions.workspaceId, workspaceId),
          );
    const session = await db
      .select()
      .from(chatSessions)
      .where(scope)
      .then((rows) => rows[0]);
    if (!session) throw notFound(id);
    return session;
  }

  async scope(id: string, userId: string): Promise<{ id: string; workspace_id: string }> {
    const session = await this.owned(id, userId);
    return { id: session.id, workspace_id: String(session.workspaceId) };
  }

  async requireMessageSource(input: {
    sessionId: string;
    messageId: string;
    userId: string;
    workspaceId: number;
  }): Promise<{
    session: typeof chatSessions.$inferSelect;
    message: typeof chatMessages.$inferSelect;
  }> {
    const { db } = getDatabase();
    const session = await db
      .select()
      .from(chatSessions)
      .where(
        and(
          eq(chatSessions.id, input.sessionId),
          eq(chatSessions.userId, input.userId),
          eq(chatSessions.workspaceId, input.workspaceId),
        ),
      )
      .then((rows) => rows[0]);
    if (!session) throw new CardSourceUnavailableError();
    const sourceMessage = await db
      .select()
      .from(chatMessages)
      .where(and(eq(chatMessages.id, input.messageId), eq(chatMessages.sessionId, input.sessionId)))
      .then((rows) => rows[0]);
    if (!sourceMessage) throw new CardSourceUnavailableError();
    return { session, message: sourceMessage };
  }

  async sourceWindow(input: {
    sessionId: string;
    messageId: string;
    userId: string;
    workspaceId: number;
  }): Promise<SessionDetail> {
    const source = await this.requireMessageSource(input);
    return await this.detail(source.session, 50, source.message.sequence + 50);
  }

  private async summary(
    session: typeof chatSessions.$inferSelect,
    messageCount?: number,
  ): Promise<SessionSummary> {
    const { db } = getDatabase();
    await this.expireStaleTurns(session.id);

    const active = await db
      .select({ id: chatTurns.id, status: chatTurns.status })
      .from(chatTurns)
      .where(
        and(
          eq(chatTurns.sessionId, session.id),
          sql`${chatTurns.status} IN ('pending', 'streaming')`,
        ),
      )
      .then((rows) => rows[0]);

    const resolvedMessageCount =
      messageCount ??
      (
        await db
          .select({ count: count(chatMessages.id) })
          .from(chatMessages)
          .where(eq(chatMessages.sessionId, session.id))
          .then((rows) => rows[0])
      )?.count ??
      0;

    return {
      id: session.id,
      workspace_id: String(session.workspaceId),
      title: session.title,
      workflow_id: session.workflowId as SessionSummary["workflow_id"],
      created_at: session.createdAt,
      updated_at: session.updatedAt,
      message_count: resolvedMessageCount,
      active_turn:
        active && (active.status === "pending" || active.status === "streaming")
          ? { id: active.id, status: active.status }
          : null,
    };
  }

  private async detail(
    session: typeof chatSessions.$inferSelect,
    messageLimit: number,
    beforeSequence?: number,
  ): Promise<SessionDetail> {
    const { db } = getDatabase();
    await this.expireStaleTurns(session.id);
    const limit = Math.max(1, Math.min(200, messageLimit));
    const predicate =
      beforeSequence === undefined
        ? eq(chatMessages.sessionId, session.id)
        : and(eq(chatMessages.sessionId, session.id), lt(chatMessages.sequence, beforeSequence));

    const rows = await db
      .select()
      .from(chatMessages)
      .where(predicate)
      .orderBy(desc(chatMessages.sequence))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const ordered = rows.slice(0, limit).reverse();

    const turnRows = await db
      .select({ id: chatTurns.id, status: chatTurns.status })
      .from(chatTurns)
      .where(eq(chatTurns.sessionId, session.id));

    const statuses = new Map(turnRows.map((turn) => [turn.id, turn.status as TurnStatus]));

    const items = ordered.map((row) =>
      message(row, row.turnId ? (statuses.get(row.turnId) ?? null) : null),
    );

    const messageCount =
      (
        await db
          .select({ count: count(chatMessages.id) })
          .from(chatMessages)
          .where(eq(chatMessages.sessionId, session.id))
          .then((countRows) => countRows[0])
      )?.count ?? 0;

    return {
      ...(await this.summary(session, messageCount)),
      messages: { items, next_cursor: hasMore && items[0] ? String(items[0].sequence) : null },
    };
  }

  async list(
    workspaceId: number,
    userId: string,
    limit: number,
    cursor?: string,
  ): Promise<CursorPage<SessionSummary>> {
    const { db } = getDatabase();
    const pageSize = Math.max(1, Math.min(100, limit));
    const cursorValue = cursor ? decodeCursor(cursor) : undefined;
    const scope = cursorValue
      ? and(
          eq(chatSessions.workspaceId, workspaceId),
          eq(chatSessions.userId, userId),
          or(
            lt(chatSessions.updatedAt, cursorValue.updatedAt),
            and(
              eq(chatSessions.updatedAt, cursorValue.updatedAt),
              lt(chatSessions.id, cursorValue.id),
            ),
          ),
        )
      : and(eq(chatSessions.workspaceId, workspaceId), eq(chatSessions.userId, userId));

    const rows = await db
      .select({ session: chatSessions, messageCount: count(chatMessages.id) })
      .from(chatSessions)
      .leftJoin(chatMessages, eq(chatMessages.sessionId, chatSessions.id))
      .where(scope)
      .groupBy(chatSessions.id)
      .orderBy(desc(chatSessions.updatedAt), desc(chatSessions.id))
      .limit(pageSize);

    const items: SessionSummary[] = [];
    for (const { session, messageCount } of rows) {
      items.push(await this.summary(session, messageCount));
    }

    const last = rows.at(-1)?.session;
    return {
      items,
      next_cursor: rows.length === pageSize && last ? encodeCursor(last.updatedAt, last.id) : null,
    };
  }

  async create(
    workspaceId: number,
    userId: string,
    title: string,
    workflowId: SessionSummary["workflow_id"],
  ): Promise<SessionDetail> {
    const { db } = getDatabase();
    const timestamp = now();
    const id = crypto.randomUUID();

    await db.insert(chatSessions).values({
      id,
      workspaceId,
      userId,
      title,
      workflowId,
      autoTitlePending: true,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    const created = await db
      .select()
      .from(chatSessions)
      .where(
        and(
          eq(chatSessions.id, id),
          eq(chatSessions.userId, userId),
          eq(chatSessions.workspaceId, workspaceId),
        ),
      )
      .then((rows) => rows[0]);

    if (!created) throw notFound(id);
    return await this.detail(created, 50);
  }

  async get(
    id: string,
    userId: string,
    messageLimit = 50,
    beforeSequence?: number,
  ): Promise<SessionDetail> {
    const session = await this.owned(id, userId);
    return await this.detail(session, messageLimit, beforeSequence);
  }

  async bootstrap(
    workspaceId: number,
    userId: string,
  ): Promise<{ session: SessionDetail; created: boolean }> {
    const { db } = getDatabase();

    const result = await db.transaction(async (tx) => {
      const existing = await tx
        .select({ sessionId: chatSessionBootstraps.sessionId })
        .from(chatSessionBootstraps)
        .where(
          and(
            eq(chatSessionBootstraps.workspaceId, workspaceId),
            eq(chatSessionBootstraps.userId, userId),
          ),
        )
        .then((rows) => rows[0]);

      if (existing) {
        const session = await tx
          .select()
          .from(chatSessions)
          .where(and(eq(chatSessions.id, existing.sessionId), eq(chatSessions.userId, userId)))
          .then((rows) => rows[0]);
        if (!session) throw notFound(existing.sessionId);
        return { session, created: false };
      }

      const timestamp = now();
      const id = crypto.randomUUID();

      await tx.insert(chatSessions).values({
        id,
        workspaceId,
        userId,
        title: "新对话",
        workflowId: "blank",
        autoTitlePending: true,
        createdAt: timestamp,
        updatedAt: timestamp,
      });

      await tx.insert(chatSessionBootstraps).values({ workspaceId, userId, sessionId: id });

      const session = await tx
        .select()
        .from(chatSessions)
        .where(and(eq(chatSessions.id, id), eq(chatSessions.userId, userId)))
        .then((rows) => rows[0]);
      if (!session) throw notFound(id);

      return { session, created: true };
    });

    return {
      session: await this.detail(result.session, 50),
      created: result.created,
    };
  }

  async fork(
    sourceSessionId: string,
    userId: string,
    sourceMessageId: string,
  ): Promise<SessionDetail> {
    const { db } = getDatabase();

    const id = await db.transaction(async (tx) => {
      const source = await tx
        .select()
        .from(chatSessions)
        .where(and(eq(chatSessions.id, sourceSessionId), eq(chatSessions.userId, userId)))
        .then((rows) => rows[0]);
      if (!source) throw notFound(sourceSessionId);

      const active = await tx
        .select({ id: chatTurns.id })
        .from(chatTurns)
        .where(
          and(
            eq(chatTurns.sessionId, source.id),
            sql`${chatTurns.status} IN ('pending', 'streaming')`,
          ),
        )
        .then((rows) => rows[0]);
      if (active) throw busy();

      const target = await tx
        .select({ message: chatMessages, turnStatus: chatTurns.status })
        .from(chatMessages)
        .leftJoin(chatTurns, eq(chatMessages.turnId, chatTurns.id))
        .where(and(eq(chatMessages.id, sourceMessageId), eq(chatMessages.sessionId, source.id)))
        .then((rows) => rows[0]);

      const eligible =
        target?.message.role === "user" ||
        (target?.message.role === "assistant" &&
          (target.message.turnId === null || target.turnStatus === "completed"));

      if (!target || !eligible) throw notFound(sourceSessionId);

      const boundary =
        target.message.role === "assistant"
          ? lte(chatMessages.sequence, target.message.sequence)
          : lt(chatMessages.sequence, target.message.sequence);

      const sourceMessages = await tx
        .select()
        .from(chatMessages)
        .where(and(eq(chatMessages.sessionId, source.id), boundary))
        .orderBy(asc(chatMessages.sequence));

      const id = crypto.randomUUID();
      const timestamp = now();
      const title = truncate(`Fork · ${source.title}`, 80);

      await tx.insert(chatSessions).values({
        id,
        workspaceId: source.workspaceId,
        userId,
        title,
        workflowId: source.workflowId,
        autoTitlePending: true,
        sourceSessionId: source.id,
        sourceMessageId: target.message.id,
        createdAt: timestamp,
        updatedAt: timestamp,
      });

      for (const item of sourceMessages) {
        const messageId = crypto.randomUUID();

        await tx.insert(chatMessages).values({
          id: messageId,
          sessionId: id,
          sequence: item.sequence,
          turnId: null,
          role: item.role,
          partsJson: item.partsJson,
          referencesJson: item.referencesJson,
          citationStatus: item.citationStatus,
          citationDiagnosticsJson: item.citationDiagnosticsJson,
          createdAt: timestamp,
        });

        const snapshots = await tx
          .select()
          .from(chatRetrievalSnapshots)
          .where(eq(chatRetrievalSnapshots.assistantMessageId, item.id));

        if (snapshots.length) {
          await tx
            .insert(chatRetrievalSnapshots)
            .values(snapshots.map((snapshot) => ({ ...snapshot, assistantMessageId: messageId })));
        }
      }

      return id;
    });

    return await this.get(id, userId, 200);
  }

  async rename(id: string, userId: string, title: string): Promise<SessionSummary> {
    const { db } = getDatabase();
    const found = await this.owned(id, userId);

    const active = await db
      .select({ id: chatTurns.id })
      .from(chatTurns)
      .where(
        and(
          eq(chatTurns.sessionId, found.id),
          sql`${chatTurns.status} IN ('pending', 'streaming')`,
        ),
      )
      .then((rows) => rows[0]);

    if (active) throw busy();

    const updatedAt = now();
    await db
      .update(chatSessions)
      .set({ title, autoTitlePending: false, updatedAt })
      .where(and(eq(chatSessions.id, id), eq(chatSessions.userId, userId)));

    return await this.summary({ ...found, title, autoTitlePending: false, updatedAt });
  }

  async isAutoTitlePending(id: string, userId: string): Promise<boolean> {
    return (await this.owned(id, userId)).autoTitlePending;
  }

  async setGeneratedTitle(
    id: string,
    userId: string,
    title: string,
  ): Promise<SessionSummary | null> {
    const { db } = getDatabase();
    const found = await this.owned(id, userId);
    const value = truncate(title.replace(/\s+/g, " ").trim(), 80);
    if (!value) return null;

    const updatedAt = now();
    const result = await db
      .update(chatSessions)
      .set({ title: value, autoTitlePending: false, updatedAt })
      .where(
        and(
          eq(chatSessions.id, id),
          eq(chatSessions.userId, userId),
          eq(chatSessions.autoTitlePending, true),
        ),
      )
      .returning({ id: chatSessions.id });

    if (result.length !== 1) return null;
    return await this.summary({ ...found, title: value, autoTitlePending: false, updatedAt });
  }

  async delete(id: string, userId: string): Promise<void> {
    const { db } = getDatabase();
    const found = await this.owned(id, userId);

    const active = await db
      .select({ id: chatTurns.id })
      .from(chatTurns)
      .where(
        and(
          eq(chatTurns.sessionId, found.id),
          sql`${chatTurns.status} IN ('pending', 'streaming')`,
        ),
      )
      .then((rows) => rows[0]);

    if (active) throw busy();

    await db
      .delete(chatSessions)
      .where(and(eq(chatSessions.id, id), eq(chatSessions.userId, userId)));
  }

  async messages(
    id: string,
    userId: string,
    messageLimit = 50,
    beforeSequence?: number,
  ): Promise<ChatMessage[]> {
    const detail = await this.get(id, userId, messageLimit, beforeSequence);
    return detail.messages.items;
  }

  async addMessage(
    id: string,
    userId: string,
    role: ChatMessage["role"],
    parts: AnswerPart[],
    references: SourceReference[],
    turnId?: string,
  ): Promise<ChatMessage> {
    const { db } = getDatabase();

    const result = await db.transaction(async (tx) => {
      const session = await tx
        .select()
        .from(chatSessions)
        .where(and(eq(chatSessions.id, id), eq(chatSessions.userId, userId)))
        .then((rows) => rows[0]);
      if (!session) throw notFound(id);

      const sequence =
        (
          await tx
            .select({ value: sql<number>`coalesce(max(${chatMessages.sequence}), 0) + 1` })
            .from(chatMessages)
            .where(eq(chatMessages.sessionId, session.id))
            .then((rows) => rows[0])
        )?.value ?? 1;

      const timestamp = now();
      const row = {
        id: crypto.randomUUID(),
        sessionId: id,
        sequence,
        turnId: turnId ?? null,
        role,
        partsJson: parts,
        referencesJson: references,
        citationStatus: null,
        citationDiagnosticsJson: null,
        createdAt: timestamp,
      };

      await tx.insert(chatMessages).values(row);

      await tx
        .update(chatSessions)
        .set({ updatedAt: timestamp })
        .where(and(eq(chatSessions.id, id), eq(chatSessions.userId, userId)));

      const turnStatus = turnId
        ? (((
            await tx
              .select({ status: chatTurns.status })
              .from(chatTurns)
              .where(eq(chatTurns.id, turnId))
              .then((rows) => rows[0])
          )?.status as TurnStatus) ?? null)
        : null;

      return { row, turnStatus };
    });

    return message(result.row, result.turnStatus);
  }

  async beginTurn(
    sessionId: string,
    userId: string,
    workspaceId: number,
    idempotencyKey: string,
    text: string,
  ): Promise<{ turnId: string; userMessage: ChatMessage; replay: boolean; status: TurnStatus }> {
    const { db } = getDatabase();

    return await db.transaction(async (tx) => {
      const session = await tx
        .select()
        .from(chatSessions)
        .where(
          and(
            eq(chatSessions.id, sessionId),
            eq(chatSessions.userId, userId),
            eq(chatSessions.workspaceId, workspaceId),
          ),
        )
        .then((rows) => rows[0]);
      if (!session) throw notFound(sessionId);

      await tx
        .update(chatTurns)
        .set({ status: "failed", errorCode: "TURN_STALE", updatedAt: now() })
        .where(
          and(
            eq(chatTurns.sessionId, session.id),
            sql`${chatTurns.status} IN ('pending', 'streaming')`,
            lt(chatTurns.heartbeatAt, staleTurnThreshold()),
          ),
        );

      const existing = await tx
        .select()
        .from(chatTurns)
        .where(
          and(eq(chatTurns.sessionId, session.id), eq(chatTurns.idempotencyKey, idempotencyKey)),
        )
        .then((rows) => rows[0]);

      if (existing) {
        const row = await tx
          .select()
          .from(chatMessages)
          .where(
            and(
              eq(chatMessages.id, existing.userMessageId),
              eq(chatMessages.sessionId, session.id),
            ),
          )
          .then((rows) => rows[0]);

        if (!row) throw new Error("Turn message missing");

        return {
          turnId: existing.id,
          userMessage: message(row, existing.status as TurnStatus),
          replay: true,
          status: existing.status as TurnStatus,
        };
      }

      const active = await tx
        .select({ id: chatTurns.id })
        .from(chatTurns)
        .where(
          and(
            eq(chatTurns.sessionId, session.id),
            sql`${chatTurns.status} IN ('pending', 'streaming')`,
          ),
        )
        .then((rows) => rows[0]);

      if (active) throw busy();

      const timestamp = now();
      const turnId = crypto.randomUUID();
      const messageId = crypto.randomUUID();
      const sequence =
        (
          await tx
            .select({ value: sql<number>`coalesce(max(${chatMessages.sequence}), 0) + 1` })
            .from(chatMessages)
            .where(eq(chatMessages.sessionId, session.id))
            .then((rows) => rows[0])
        )?.value ?? 1;

      await tx.insert(chatMessages).values({
        id: messageId,
        sessionId: session.id,
        sequence,
        turnId,
        role: "user",
        partsJson: [{ type: "text", text }],
        referencesJson: [],
        createdAt: timestamp,
      });

      await tx.insert(chatTurns).values({
        id: turnId,
        sessionId: session.id,
        idempotencyKey,
        status: "pending",
        userMessageId: messageId,
        assistantMessageId: null,
        errorCode: null,
        createdAt: timestamp,
        updatedAt: timestamp,
        heartbeatAt: timestamp,
      });

      await tx
        .update(chatSessions)
        .set({ updatedAt: timestamp })
        .where(eq(chatSessions.id, session.id));

      return {
        turnId,
        userMessage: message(
          {
            id: messageId,
            sessionId: session.id,
            sequence,
            turnId,
            role: "user",
            partsJson: [{ type: "text", text }],
            referencesJson: [],
            citationStatus: null,
            citationDiagnosticsJson: null,
            createdAt: timestamp,
          },
          "pending",
        ),
        replay: false,
        status: "pending",
      };
    });
  }

  async markTurnStreaming(turnId: string): Promise<void> {
    const { db } = getDatabase();
    await db
      .update(chatTurns)
      .set({ status: "streaming", updatedAt: now(), heartbeatAt: now() })
      .where(and(eq(chatTurns.id, turnId), eq(chatTurns.status, "pending")));
  }

  async completeTurn(
    turnId: string,
    parts: AnswerPart[],
    references: SourceReference[],
    citationStatus: CitationIntegrityStatus,
    citationDiagnostics: CitationDiagnostics | undefined,
    snapshots: readonly RawRetrievalSnapshot[],
  ): Promise<ChatMessage | null> {
    const { db } = getDatabase();

    return await db.transaction(async (tx) => {
      const turn = await tx
        .select()
        .from(chatTurns)
        .where(eq(chatTurns.id, turnId))
        .then((rows) => rows[0]);
      if (!turn) throw new Error(`Turn not found: ${turnId}`);

      const session = (
        await tx
          .select({ session: chatSessions })
          .from(chatSessions)
          .innerJoin(chatTurns, eq(chatTurns.sessionId, chatSessions.id))
          .where(and(eq(chatTurns.id, turnId), eq(chatSessions.id, turn.sessionId)))
          .then((rows) => rows[0])
      )?.session;
      if (!session) throw new Error(`Turn not found: ${turnId}`);

      const timestamp = now();
      const sequence =
        (
          await tx
            .select({ value: sql<number>`coalesce(max(${chatMessages.sequence}), 0) + 1` })
            .from(chatMessages)
            .where(eq(chatMessages.sessionId, session.id))
            .then((rows) => rows[0])
        )?.value ?? 1;

      const row = {
        id: crypto.randomUUID(),
        sessionId: session.id,
        sequence,
        turnId,
        role: "assistant" as const,
        partsJson: parts,
        referencesJson: references,
        citationStatus,
        citationDiagnosticsJson: citationDiagnostics ?? null,
        createdAt: timestamp,
      };

      const claimed = await tx
        .update(chatTurns)
        .set({
          status: "completed",
          assistantMessageId: row.id,
          updatedAt: timestamp,
          heartbeatAt: timestamp,
        })
        .where(and(eq(chatTurns.id, turnId), sql`${chatTurns.status} IN ('pending', 'streaming')`))
        .returning({ id: chatTurns.id });

      if (claimed.length !== 1) return null;

      await tx.insert(chatMessages).values(row);

      if (snapshots.length) {
        await tx.insert(chatRetrievalSnapshots).values(
          snapshots.map((snapshot) => ({
            assistantMessageId: row.id,
            rank: snapshot.rank,
            resultId: snapshot.resultId,
            knowledgeId: snapshot.knowledgeId,
            score: snapshot.score,
            matchType: snapshot.matchType,
            subChunkIdsJson: snapshot.subChunkIds,
            content: snapshot.content,
            unitFingerprintsJson: snapshot.unitFingerprints,
          })),
        );
      }

      await tx
        .update(chatSessions)
        .set({ updatedAt: timestamp })
        .where(eq(chatSessions.id, session.id));

      return message(row, "completed");
    });
  }

  async terminateTurn(
    turnId: string,
    status: Exclude<TurnStatus, "pending" | "streaming" | "completed">,
    errorCode: string | null = null,
  ): Promise<boolean> {
    const { db } = getDatabase();
    const result = await db
      .update(chatTurns)
      .set({ status, errorCode, updatedAt: now(), heartbeatAt: now() })
      .where(and(eq(chatTurns.id, turnId), sql`${chatTurns.status} IN ('pending', 'streaming')`))
      .returning({ id: chatTurns.id });

    return result.length === 1;
  }

  async heartbeatTurn(turnId: string): Promise<void> {
    const { db } = getDatabase();
    await db
      .update(chatTurns)
      .set({ heartbeatAt: now(), updatedAt: now() })
      .where(and(eq(chatTurns.id, turnId), sql`${chatTurns.status} IN ('pending', 'streaming')`));
  }

  async getTurn(
    sessionId: string,
    userId: string,
    turnId: string,
  ): Promise<typeof chatTurns.$inferSelect> {
    const { db } = getDatabase();
    const session = await this.owned(sessionId, userId);
    const turn = await db
      .select()
      .from(chatTurns)
      .where(and(eq(chatTurns.id, turnId), eq(chatTurns.sessionId, session.id)))
      .then((rows) => rows[0]);

    if (!turn) throw notFound(sessionId);
    return turn;
  }
}
