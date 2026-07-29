import { and, asc, eq, gt, sql } from "drizzle-orm";
import type { SessionDetail, WorkspaceCard } from "@/shared/contracts";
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
  list(workspaceId: number, userId: string): WorkspaceCard[] {
    const { db } = getDatabase();
    return db
      .select()
      .from(workspaceCards)
      .where(and(eq(workspaceCards.workspaceId, workspaceId), eq(workspaceCards.userId, userId)))
      .orderBy(asc(workspaceCards.position))
      .all()
      .map(card);
  }

  create(
    workspaceId: number,
    userId: string,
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
          .where(
            and(eq(workspaceCards.workspaceId, workspaceId), eq(workspaceCards.userId, userId)),
          )
          .get()?.position ?? -1) + 1;
      const id = crypto.randomUUID();
      const timestamp = now();
      db.insert(workspaceCards)
        .values({
          id,
          workspaceId,
          userId,
          content: value,
          position,
          createdAt: timestamp,
          updatedAt: timestamp,
          sourceSessionId,
          sourceMessageId,
        })
        .run();
      return card({
        id,
        workspaceId,
        userId,
        content: value,
        position,
        createdAt: timestamp,
        updatedAt: timestamp,
        sourceSessionId,
        sourceMessageId,
      });
    });
  }

  update(workspaceId: number, userId: string, id: string, content: string): WorkspaceCard {
    const value = contentValue(content);
    const { db } = getDatabase();
    const scope = and(
      eq(workspaceCards.workspaceId, workspaceId),
      eq(workspaceCards.userId, userId),
      eq(workspaceCards.id, id),
    );
    const existing = db.select().from(workspaceCards).where(scope).get();
    if (!existing) throw new CardNotFoundError();
    const updatedAt = now();
    db.update(workspaceCards).set({ content: value, updatedAt }).where(scope).run();
    return card({ ...existing, content: value, updatedAt });
  }

  delete(workspaceId: number, userId: string, id: string): void {
    const { db } = getDatabase();
    db.transaction(() => {
      const scope = and(
        eq(workspaceCards.workspaceId, workspaceId),
        eq(workspaceCards.userId, userId),
        eq(workspaceCards.id, id),
      );
      const existing = db.select().from(workspaceCards).where(scope).get();
      if (!existing) throw new CardNotFoundError();
      db.delete(workspaceCards).where(scope).run();
      const later = db
        .select()
        .from(workspaceCards)
        .where(
          and(
            eq(workspaceCards.workspaceId, workspaceId),
            eq(workspaceCards.userId, userId),
            gt(workspaceCards.position, existing.position),
          ),
        )
        .orderBy(asc(workspaceCards.position))
        .all();
      for (const row of later)
        db.update(workspaceCards)
          .set({ position: -(row.position + 1) })
          .where(eq(workspaceCards.id, row.id))
          .run();
      for (const [offset, row] of later.entries())
        db.update(workspaceCards)
          .set({ position: existing.position + offset })
          .where(eq(workspaceCards.id, row.id))
          .run();
    });
  }

  deleteForUser(workspaceId: number, userId: string): void {
    const { db } = getDatabase();
    db.delete(workspaceCards)
      .where(and(eq(workspaceCards.workspaceId, workspaceId), eq(workspaceCards.userId, userId)))
      .run();
  }

  source(
    workspaceId: number,
    id: string,
    userId: string,
  ): { session: SessionDetail; target_message_id: string } {
    const { db } = getDatabase();
    const existing = db
      .select()
      .from(workspaceCards)
      .where(
        and(
          eq(workspaceCards.workspaceId, workspaceId),
          eq(workspaceCards.userId, userId),
          eq(workspaceCards.id, id),
        ),
      )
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

  reorder(workspaceId: number, userId: string, cardIds: string[]): WorkspaceCard[] {
    const { db } = getDatabase();
    return db.transaction(() => {
      const collection = and(
        eq(workspaceCards.workspaceId, workspaceId),
        eq(workspaceCards.userId, userId),
      );
      const rows = db
        .select()
        .from(workspaceCards)
        .where(collection)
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
          .where(and(collection, eq(workspaceCards.id, id)))
          .run();
      for (const [index, id] of cardIds.entries())
        db.update(workspaceCards)
          .set({ position: index, updatedAt: timestamp })
          .where(and(collection, eq(workspaceCards.id, id)))
          .run();
      return db
        .select()
        .from(workspaceCards)
        .where(collection)
        .orderBy(asc(workspaceCards.position))
        .all()
        .map(card);
    });
  }
}
