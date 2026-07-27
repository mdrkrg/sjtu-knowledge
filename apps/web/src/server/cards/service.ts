import { and, asc, eq, gt, sql } from "drizzle-orm";
import type { WorkspaceCard } from "@/shared/contracts";
import { getDatabase } from "../db/client";
import { workspaceCards } from "../db/schema";
import { SessionService } from "../sessions/service";
import { CardNotFoundError, CardSourceUnavailableError } from "./errors";

export { CardNotFoundError, CardSourceUnavailableError } from "./errors";

const now = (): string => new Date().toISOString();
const codePoints = (value: string) => Array.from(value).length;
const card = (row: typeof workspaceCards.$inferSelect): WorkspaceCard => ({
  id: row.id,
  workspace_id: String(row.workspaceId),
  content: row.content,
  position: row.position,
  created_at: row.createdAt,
  updated_at: row.updatedAt,
  source_session_id: row.sourceSessionId,
  source_message_id: row.sourceMessageId,
});

const contentValue = (content: string): string => {
  const value = content.trim();
  if (!value || codePoints(value) > 5000) throw new Error("Invalid card content");
  return value;
};

export class CardService {
  list(workspaceId: number): WorkspaceCard[] {
    const { db } = getDatabase();
    return db
      .select()
      .from(workspaceCards)
      .where(eq(workspaceCards.workspaceId, workspaceId))
      .orderBy(asc(workspaceCards.position))
      .all()
      .map(card);
  }

  create(
    workspaceId: number,
    content: string,
    sourceSessionId: string | null = null,
    sourceMessageId: string | null = null,
  ): WorkspaceCard {
    const value = contentValue(content);
    const { db } = getDatabase();
    return db.transaction(() => {
      const position =
        (db
          .select({ position: sql<number>`coalesce(max(${workspaceCards.position}), -1)` })
          .from(workspaceCards)
          .where(eq(workspaceCards.workspaceId, workspaceId))
          .get()?.position ?? -1) + 1;
      const id = crypto.randomUUID();
      const timestamp = now();
      db.insert(workspaceCards)
        .values({
          id,
          workspaceId,
          content: value,
          position,
          createdAt: timestamp,
          updatedAt: timestamp,
          sourceSessionId,
          sourceMessageId,
        })
        .run();
      return {
        id,
        workspace_id: String(workspaceId),
        content: value,
        position,
        created_at: timestamp,
        updated_at: timestamp,
        source_session_id: sourceSessionId,
        source_message_id: sourceMessageId,
      };
    });
  }

  update(workspaceId: number, id: string, content: string): WorkspaceCard {
    const value = contentValue(content);
    const { db } = getDatabase();
    const existing = db
      .select()
      .from(workspaceCards)
      .where(and(eq(workspaceCards.workspaceId, workspaceId), eq(workspaceCards.id, id)))
      .get();
    if (!existing) throw new CardNotFoundError();
    const updatedAt = now();
    db.update(workspaceCards)
      .set({ content: value, updatedAt })
      .where(and(eq(workspaceCards.workspaceId, workspaceId), eq(workspaceCards.id, id)))
      .run();
    return card({ ...existing, content: value, updatedAt });
  }

  delete(workspaceId: number, id: string): void {
    const { db } = getDatabase();
    db.transaction(() => {
      const existing = db
        .select()
        .from(workspaceCards)
        .where(and(eq(workspaceCards.workspaceId, workspaceId), eq(workspaceCards.id, id)))
        .get();
      if (!existing) throw new CardNotFoundError();
      db.delete(workspaceCards)
        .where(and(eq(workspaceCards.workspaceId, workspaceId), eq(workspaceCards.id, id)))
        .run();
      const later = db
        .select()
        .from(workspaceCards)
        .where(
          and(
            eq(workspaceCards.workspaceId, workspaceId),
            gt(workspaceCards.position, existing.position),
          ),
        )
        .orderBy(asc(workspaceCards.position))
        .all();
      for (const row of later)
        db.update(workspaceCards)
          .set({ position: -(row.position + 1) })
          .where(and(eq(workspaceCards.workspaceId, workspaceId), eq(workspaceCards.id, row.id)))
          .run();
      for (const [offset, row] of later.entries())
        db.update(workspaceCards)
          .set({ position: existing.position + offset })
          .where(and(eq(workspaceCards.workspaceId, workspaceId), eq(workspaceCards.id, row.id)))
          .run();
    });
  }

  source(
    workspaceId: number,
    id: string,
    userId: string,
  ): { session: import("@/shared/contracts").SessionDetail; target_message_id: string } {
    const { db } = getDatabase();
    const existing = db
      .select()
      .from(workspaceCards)
      .where(and(eq(workspaceCards.workspaceId, workspaceId), eq(workspaceCards.id, id)))
      .get();
    if (!existing) throw new CardNotFoundError();
    if (!existing.sourceSessionId || !existing.sourceMessageId)
      throw new CardSourceUnavailableError();
    const session = new SessionService().sourceWindow({
      sessionId: existing.sourceSessionId,
      messageId: existing.sourceMessageId,
      userId,
      workspaceId,
    });
    return { session, target_message_id: existing.sourceMessageId };
  }

  reorder(workspaceId: number, cardIds: string[]): WorkspaceCard[] {
    const { db } = getDatabase();
    return db.transaction(() => {
      const rows = db
        .select()
        .from(workspaceCards)
        .where(eq(workspaceCards.workspaceId, workspaceId))
        .orderBy(asc(workspaceCards.position))
        .all();
      const currentIds = new Set(rows.map((item) => item.id));
      if (
        cardIds.length !== rows.length ||
        new Set(cardIds).size !== cardIds.length ||
        cardIds.some((id) => !currentIds.has(id))
      )
        throw new Error("Invalid card order");
      const timestamp = now();
      for (const [index, id] of cardIds.entries())
        db.update(workspaceCards)
          .set({ position: -(index + 1), updatedAt: timestamp })
          .where(and(eq(workspaceCards.workspaceId, workspaceId), eq(workspaceCards.id, id)))
          .run();
      for (const [index, id] of cardIds.entries())
        db.update(workspaceCards)
          .set({ position: index, updatedAt: timestamp })
          .where(and(eq(workspaceCards.workspaceId, workspaceId), eq(workspaceCards.id, id)))
          .run();
      return db
        .select()
        .from(workspaceCards)
        .where(eq(workspaceCards.workspaceId, workspaceId))
        .orderBy(asc(workspaceCards.position))
        .all()
        .map(card);
    });
  }
}
