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
  private expireStaleTurns(sessionId: string): void {
    const { db } = getDatabase();
    db.update(chatTurns)
      .set({ status: "failed", errorCode: "TURN_STALE", updatedAt: now() })
      .where(
        and(
          eq(chatTurns.sessionId, sessionId),
          sql`${chatTurns.status} IN ('pending', 'streaming')`,
          lt(chatTurns.heartbeatAt, staleTurnThreshold()),
        ),
      )
      .run();
  }

  private owned(id: string, userId: string, workspaceId?: number) {
    const { db } = getDatabase();
    const scope =
      workspaceId === undefined
        ? and(eq(chatSessions.id, id), eq(chatSessions.userId, userId))
        : and(
            eq(chatSessions.id, id),
            eq(chatSessions.userId, userId),
            eq(chatSessions.workspaceId, workspaceId),
          );
    const session = db.select().from(chatSessions).where(scope).get();
    if (!session) throw notFound(id);
    return session;
  }
  scope(id: string, userId: string): { id: string; workspace_id: string } {
    const session = this.owned(id, userId);
    return { id: session.id, workspace_id: String(session.workspaceId) };
  }

  requireMessageSource(input: {
    sessionId: string;
    messageId: string;
    userId: string;
    workspaceId: number;
  }): {
    session: typeof chatSessions.$inferSelect;
    message: typeof chatMessages.$inferSelect;
  } {
    const { db } = getDatabase();
    const session = db
      .select()
      .from(chatSessions)
      .where(
        and(
          eq(chatSessions.id, input.sessionId),
          eq(chatSessions.userId, input.userId),
          eq(chatSessions.workspaceId, input.workspaceId),
        ),
      )
      .get();
    if (!session) throw new CardSourceUnavailableError();
    const sourceMessage = db
      .select()
      .from(chatMessages)
      .where(and(eq(chatMessages.id, input.messageId), eq(chatMessages.sessionId, input.sessionId)))
      .get();
    if (!sourceMessage) throw new CardSourceUnavailableError();
    return { session, message: sourceMessage };
  }

  sourceWindow(input: {
    sessionId: string;
    messageId: string;
    userId: string;
    workspaceId: number;
  }): SessionDetail {
    const source = this.requireMessageSource(input);
    return this.detail(source.session, 50, source.message.sequence + 50);
  }

  private summary(
    session: typeof chatSessions.$inferSelect,
    messageCount?: number,
  ): SessionSummary {
    const { db } = getDatabase();
    this.expireStaleTurns(session.id);

    const active = db
      .select({ id: chatTurns.id, status: chatTurns.status })
      .from(chatTurns)
      .where(
        and(
          eq(chatTurns.sessionId, session.id),
          sql`${chatTurns.status} IN ('pending', 'streaming')`,
        ),
      )
      .get();
    return {
      id: session.id,
      workspace_id: String(session.workspaceId),
      title: session.title,
      workflow_id: session.workflowId as SessionSummary["workflow_id"],
      created_at: session.createdAt,
      updated_at: session.updatedAt,
      message_count:
        messageCount ??
        db
          .select({ count: count(chatMessages.id) })
          .from(chatMessages)
          .where(eq(chatMessages.sessionId, session.id))
          .get()?.count ??
        0,
      active_turn:
        active && (active.status === "pending" || active.status === "streaming")
          ? { id: active.id, status: active.status }
          : null,
    };
  }

  private detail(
    session: typeof chatSessions.$inferSelect,
    messageLimit: number,
    beforeSequence?: number,
  ): SessionDetail {
    const { db } = getDatabase();
    this.expireStaleTurns(session.id);
    const limit = Math.max(1, Math.min(200, messageLimit));
    const predicate =
      beforeSequence === undefined
        ? eq(chatMessages.sessionId, session.id)
        : and(eq(chatMessages.sessionId, session.id), lt(chatMessages.sequence, beforeSequence));
    const rows = db
      .select()
      .from(chatMessages)
      .where(predicate)
      .orderBy(desc(chatMessages.sequence))
      .limit(limit + 1)
      .all();
    const hasMore = rows.length > limit;
    const ordered = rows.slice(0, limit).reverse();
    const statuses = new Map(
      db
        .select({ id: chatTurns.id, status: chatTurns.status })
        .from(chatTurns)
        .where(eq(chatTurns.sessionId, session.id))
        .all()
        .map((turn) => [turn.id, turn.status as TurnStatus]),
    );
    const items = ordered.map((row) =>
      message(row, row.turnId ? (statuses.get(row.turnId) ?? null) : null),
    );
    return {
      ...this.summary(
        session,
        db
          .select({ count: count(chatMessages.id) })
          .from(chatMessages)
          .where(eq(chatMessages.sessionId, session.id))
          .get()?.count ?? 0,
      ),
      messages: { items, next_cursor: hasMore && items[0] ? String(items[0].sequence) : null },
    };
  }

  list(
    workspaceId: number,
    userId: string,
    limit: number,
    cursor?: string,
  ): CursorPage<SessionSummary> {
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
    const rows = db
      .select({ session: chatSessions, messageCount: count(chatMessages.id) })
      .from(chatSessions)
      .leftJoin(chatMessages, eq(chatMessages.sessionId, chatSessions.id))
      .where(scope)
      .groupBy(chatSessions.id)
      .orderBy(desc(chatSessions.updatedAt), desc(chatSessions.id))
      .limit(pageSize)
      .all();
    const items = rows.map(({ session, messageCount }) => this.summary(session, messageCount));
    const last = rows.at(-1)?.session;
    return {
      items,
      next_cursor: rows.length === pageSize && last ? encodeCursor(last.updatedAt, last.id) : null,
    };
  }

  create(
    workspaceId: number,
    userId: string,
    title: string,
    workflowId: SessionSummary["workflow_id"],
  ): SessionDetail {
    const { db } = getDatabase();
    const timestamp = now();
    const id = crypto.randomUUID();
    db.insert(chatSessions)
      .values({
        id,
        workspaceId,
        userId,
        title,
        workflowId,
        autoTitlePending: true,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
    const created = db
      .select()
      .from(chatSessions)
      .where(
        and(
          eq(chatSessions.id, id),
          eq(chatSessions.userId, userId),
          eq(chatSessions.workspaceId, workspaceId),
        ),
      )
      .get();
    if (!created) throw notFound(id);
    return this.detail(created, 50);
  }

  get(id: string, userId: string, messageLimit = 50, beforeSequence?: number): SessionDetail {
    return this.detail(this.owned(id, userId), messageLimit, beforeSequence);
  }

  bootstrap(workspaceId: number, userId: string): { session: SessionDetail; created: boolean } {
    const { db } = getDatabase();
    return db.transaction(() => {
      const existing = db
        .select({ sessionId: chatSessionBootstraps.sessionId })
        .from(chatSessionBootstraps)
        .where(
          and(
            eq(chatSessionBootstraps.workspaceId, workspaceId),
            eq(chatSessionBootstraps.userId, userId),
          ),
        )
        .get();
      if (existing) return { session: this.get(existing.sessionId, userId, 50), created: false };
      const timestamp = now();
      const id = crypto.randomUUID();
      db.insert(chatSessions)
        .values({
          id,
          workspaceId,
          userId,
          title: "新对话",
          workflowId: "blank",
          autoTitlePending: true,
          createdAt: timestamp,
          updatedAt: timestamp,
        })
        .run();
      db.insert(chatSessionBootstraps).values({ workspaceId, userId, sessionId: id }).run();
      return { session: this.get(id, userId, 50), created: true };
    });
  }

  fork(sourceSessionId: string, userId: string, sourceMessageId: string): SessionDetail {
    const { db } = getDatabase();
    return db.transaction(() => {
      const source = this.owned(sourceSessionId, userId);
      const active = db
        .select({ id: chatTurns.id })
        .from(chatTurns)
        .where(
          and(
            eq(chatTurns.sessionId, source.id),
            sql`${chatTurns.status} IN ('pending', 'streaming')`,
          ),
        )
        .get();
      if (active) throw busy();
      const target = db
        .select({ message: chatMessages, turnStatus: chatTurns.status })
        .from(chatMessages)
        .leftJoin(chatTurns, eq(chatMessages.turnId, chatTurns.id))
        .where(and(eq(chatMessages.id, sourceMessageId), eq(chatMessages.sessionId, source.id)))
        .get();
      const eligible =
        target?.message.role === "user" ||
        (target?.message.role === "assistant" &&
          (target.message.turnId === null || target.turnStatus === "completed"));
      if (!target || !eligible) throw notFound(sourceSessionId);
      const boundary =
        target.message.role === "assistant"
          ? lte(chatMessages.sequence, target.message.sequence)
          : lt(chatMessages.sequence, target.message.sequence);
      const sourceMessages = db
        .select()
        .from(chatMessages)
        .where(and(eq(chatMessages.sessionId, source.id), boundary))
        .orderBy(asc(chatMessages.sequence))
        .all();
      const id = crypto.randomUUID();
      const timestamp = now();
      const title = truncate(`Fork · ${source.title}`, 80);
      db.insert(chatSessions)
        .values({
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
        })
        .run();
      for (const item of sourceMessages) {
        const messageId = crypto.randomUUID();
        db.insert(chatMessages)
          .values({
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
          })
          .run();
        const snapshots = db
          .select()
          .from(chatRetrievalSnapshots)
          .where(eq(chatRetrievalSnapshots.assistantMessageId, item.id))
          .all();
        if (snapshots.length)
          db.insert(chatRetrievalSnapshots)
            .values(snapshots.map((snapshot) => ({ ...snapshot, assistantMessageId: messageId })))
            .run();
      }
      return this.get(id, userId, 200);
    });
  }

  rename(id: string, userId: string, title: string): SessionSummary {
    const { db } = getDatabase();
    const found = this.owned(id, userId);
    if (
      db
        .select({ id: chatTurns.id })
        .from(chatTurns)
        .where(
          and(
            eq(chatTurns.sessionId, found.id),
            sql`${chatTurns.status} IN ('pending', 'streaming')`,
          ),
        )
        .get()
    )
      throw busy();
    const updatedAt = now();
    db.update(chatSessions)
      .set({ title, autoTitlePending: false, updatedAt })
      .where(and(eq(chatSessions.id, id), eq(chatSessions.userId, userId)))
      .run();
    return this.summary({ ...found, title, autoTitlePending: false, updatedAt });
  }

  isAutoTitlePending(id: string, userId: string): boolean {
    return this.owned(id, userId).autoTitlePending;
  }

  setGeneratedTitle(id: string, userId: string, title: string): SessionSummary | null {
    const { db } = getDatabase();
    const found = this.owned(id, userId);
    const value = truncate(title.replace(/\s+/g, " ").trim(), 80);
    if (!value) return null;
    const updatedAt = now();
    const result = db
      .update(chatSessions)
      .set({ title: value, autoTitlePending: false, updatedAt })
      .where(
        and(
          eq(chatSessions.id, id),
          eq(chatSessions.userId, userId),
          eq(chatSessions.autoTitlePending, true),
        ),
      )
      .run();
    if (result.changes !== 1) return null;
    return this.summary({ ...found, title: value, autoTitlePending: false, updatedAt });
  }

  delete(id: string, userId: string): void {
    const { db } = getDatabase();
    const found = this.owned(id, userId);
    if (
      db
        .select({ id: chatTurns.id })
        .from(chatTurns)
        .where(
          and(
            eq(chatTurns.sessionId, found.id),
            sql`${chatTurns.status} IN ('pending', 'streaming')`,
          ),
        )
        .get()
    )
      throw busy();
    db.delete(chatSessions)
      .where(and(eq(chatSessions.id, id), eq(chatSessions.userId, userId)))
      .run();
  }

  messages(id: string, userId: string, messageLimit = 50, beforeSequence?: number): ChatMessage[] {
    return this.get(id, userId, messageLimit, beforeSequence).messages.items;
  }

  addMessage(
    id: string,
    userId: string,
    role: ChatMessage["role"],
    parts: AnswerPart[],
    references: SourceReference[],
    turnId?: string,
  ): ChatMessage {
    const { db } = getDatabase();
    return db.transaction(() => {
      const session = this.owned(id, userId);
      const sequence =
        db
          .select({ value: sql<number>`coalesce(max(${chatMessages.sequence}), 0) + 1` })
          .from(chatMessages)
          .where(eq(chatMessages.sessionId, session.id))
          .get()?.value ?? 1;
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
      db.insert(chatMessages).values(row).run();
      db.update(chatSessions)
        .set({ updatedAt: timestamp })
        .where(and(eq(chatSessions.id, id), eq(chatSessions.userId, userId)))
        .run();
      return message(
        row,
        turnId
          ? ((db
              .select({ status: chatTurns.status })
              .from(chatTurns)
              .where(eq(chatTurns.id, turnId))
              .get()?.status as TurnStatus) ?? null)
          : null,
      );
    });
  }

  beginTurn(
    sessionId: string,
    userId: string,
    workspaceId: number,
    idempotencyKey: string,
    text: string,
  ): { turnId: string; userMessage: ChatMessage; replay: boolean; status: TurnStatus } {
    const { db } = getDatabase();
    return db.transaction(() => {
      const session = this.owned(sessionId, userId, workspaceId);
      this.expireStaleTurns(session.id);
      const existing = db
        .select()
        .from(chatTurns)
        .where(
          and(eq(chatTurns.sessionId, session.id), eq(chatTurns.idempotencyKey, idempotencyKey)),
        )
        .get();
      if (existing) {
        const row = db
          .select()
          .from(chatMessages)
          .where(
            and(
              eq(chatMessages.id, existing.userMessageId),
              eq(chatMessages.sessionId, session.id),
            ),
          )
          .get();
        if (!row) throw new Error("Turn message missing");
        return {
          turnId: existing.id,
          userMessage: message(row, existing.status as TurnStatus),
          replay: true,
          status: existing.status as TurnStatus,
        };
      }
      if (
        db
          .select({ id: chatTurns.id })
          .from(chatTurns)
          .where(
            and(
              eq(chatTurns.sessionId, session.id),
              sql`${chatTurns.status} IN ('pending', 'streaming')`,
            ),
          )
          .get()
      )
        throw busy();
      const timestamp = now();
      const turnId = crypto.randomUUID();
      const messageId = crypto.randomUUID();
      const sequence =
        db
          .select({ value: sql<number>`coalesce(max(${chatMessages.sequence}), 0) + 1` })
          .from(chatMessages)
          .where(eq(chatMessages.sessionId, session.id))
          .get()?.value ?? 1;
      db.insert(chatMessages)
        .values({
          id: messageId,
          sessionId: session.id,
          sequence,
          turnId,
          role: "user",
          partsJson: [{ type: "text", text }],
          referencesJson: [],
          createdAt: timestamp,
        })
        .run();
      db.insert(chatTurns)
        .values({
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
        })
        .run();
      db.update(chatSessions)
        .set({ updatedAt: timestamp })
        .where(eq(chatSessions.id, session.id))
        .run();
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

  markTurnStreaming(turnId: string): void {
    const { db } = getDatabase();
    db.update(chatTurns)
      .set({ status: "streaming", updatedAt: now(), heartbeatAt: now() })
      .where(and(eq(chatTurns.id, turnId), eq(chatTurns.status, "pending")))
      .run();
  }

  completeTurn(
    turnId: string,
    parts: AnswerPart[],
    references: SourceReference[],
    citationStatus: CitationIntegrityStatus,
    citationDiagnostics: CitationDiagnostics | undefined,
    snapshots: readonly RawRetrievalSnapshot[],
  ): ChatMessage | null {
    const { db } = getDatabase();
    return db.transaction(() => {
      const turn = db.select().from(chatTurns).where(eq(chatTurns.id, turnId)).get();
      if (!turn) throw new Error(`Turn not found: ${turnId}`);
      const session = db
        .select({ session: chatSessions })
        .from(chatSessions)
        .innerJoin(chatTurns, eq(chatTurns.sessionId, chatSessions.id))
        .where(and(eq(chatTurns.id, turnId), eq(chatSessions.id, turn.sessionId)))
        .get()?.session;
      if (!session) throw new Error(`Turn not found: ${turnId}`);
      const timestamp = now();
      const sequence =
        db
          .select({ value: sql<number>`coalesce(max(${chatMessages.sequence}), 0) + 1` })
          .from(chatMessages)
          .where(eq(chatMessages.sessionId, session.id))
          .get()?.value ?? 1;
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
      const claimed = db
        .update(chatTurns)
        .set({
          status: "completed",
          assistantMessageId: row.id,
          updatedAt: timestamp,
          heartbeatAt: timestamp,
        })
        .where(and(eq(chatTurns.id, turnId), sql`${chatTurns.status} IN ('pending', 'streaming')`))
        .run();
      if (claimed.changes !== 1) return null;
      db.insert(chatMessages).values(row).run();
      if (snapshots.length)
        db.insert(chatRetrievalSnapshots)
          .values(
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
          )
          .run();
      db.update(chatSessions)
        .set({ updatedAt: timestamp })
        .where(eq(chatSessions.id, session.id))
        .run();
      return message(row, "completed");
    });
  }

  terminateTurn(
    turnId: string,
    status: Exclude<TurnStatus, "pending" | "streaming" | "completed">,
    errorCode: string | null = null,
  ): boolean {
    const { db } = getDatabase();
    const result = db
      .update(chatTurns)
      .set({ status, errorCode, updatedAt: now(), heartbeatAt: now() })
      .where(and(eq(chatTurns.id, turnId), sql`${chatTurns.status} IN ('pending', 'streaming')`))
      .run();
    return result.changes === 1;
  }

  heartbeatTurn(turnId: string): void {
    const { db } = getDatabase();
    db.update(chatTurns)
      .set({ heartbeatAt: now(), updatedAt: now() })
      .where(and(eq(chatTurns.id, turnId), sql`${chatTurns.status} IN ('pending', 'streaming')`))
      .run();
  }

  getTurn(sessionId: string, userId: string, turnId: string) {
    const { db } = getDatabase();
    const session = this.owned(sessionId, userId);
    const turn = db
      .select()
      .from(chatTurns)
      .where(and(eq(chatTurns.id, turnId), eq(chatTurns.sessionId, session.id)))
      .get();
    if (!turn) throw notFound(sessionId);
    return turn;
  }
}
