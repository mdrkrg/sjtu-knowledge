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
  async list(workspaceId: number, userId: string): Promise<WorkspaceCard[]> {
    const { db } = getDatabase();
    const rows = await db
      .select()
      .from(workspaceCards)
      .where(and(eq(workspaceCards.workspaceId, workspaceId), eq(workspaceCards.userId, userId)))
      .orderBy(asc(workspaceCards.position));
    return rows.map(card);
  }

  async create(
    workspaceId: number,
    userId: string,
    content: string,
    sourceSessionId: string | null = null,
    sourceMessageId: string | null = null,
  ): Promise<WorkspaceCard> {
    const value = contentValue(content);
    const { db } = getDatabase();
    return await db.transaction(async (tx) => {
      const last = await tx
        .select({ position: sql<number>`coalesce(max(${workspaceCards.position}), -1)` })
        .from(workspaceCards)
        .where(and(eq(workspaceCards.workspaceId, workspaceId), eq(workspaceCards.userId, userId)))
        .then((rows) => rows[0]);
      const position = (last?.position ?? -1) + 1;
      const id = crypto.randomUUID();
      const timestamp = now();
      await tx.insert(workspaceCards).values({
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

  async update(
    workspaceId: number,
    userId: string,
    id: string,
    content: string,
  ): Promise<WorkspaceCard> {
    const value = contentValue(content);
    const { db } = getDatabase();
    const scope = and(
      eq(workspaceCards.workspaceId, workspaceId),
      eq(workspaceCards.userId, userId),
      eq(workspaceCards.id, id),
    );
    const existing = await db
      .select()
      .from(workspaceCards)
      .where(scope)
      .then((rows) => rows[0]);
    if (!existing) throw new CardNotFoundError();
    const updatedAt = now();
    await db.update(workspaceCards).set({ content: value, updatedAt }).where(scope);
    return card({ ...existing, content: value, updatedAt });
  }

  async delete(workspaceId: number, userId: string, id: string): Promise<void> {
    const { db } = getDatabase();
    await db.transaction(async (tx) => {
      const scope = and(
        eq(workspaceCards.workspaceId, workspaceId),
        eq(workspaceCards.userId, userId),
        eq(workspaceCards.id, id),
      );
      const existing = await tx
        .select()
        .from(workspaceCards)
        .where(scope)
        .then((rows) => rows[0]);
      if (!existing) throw new CardNotFoundError();
      await tx.delete(workspaceCards).where(scope);
      const later = await tx
        .select()
        .from(workspaceCards)
        .where(
          and(
            eq(workspaceCards.workspaceId, workspaceId),
            eq(workspaceCards.userId, userId),
            gt(workspaceCards.position, existing.position),
          ),
        )
        .orderBy(asc(workspaceCards.position));
      for (const row of later) {
        await tx
          .update(workspaceCards)
          .set({ position: -(row.position + 1) })
          .where(eq(workspaceCards.id, row.id));
      }
      for (const [offset, row] of later.entries()) {
        await tx
          .update(workspaceCards)
          .set({ position: existing.position + offset })
          .where(eq(workspaceCards.id, row.id));
      }
    });
  }

  async deleteForUser(workspaceId: number, userId: string): Promise<void> {
    const { db } = getDatabase();
    await db
      .delete(workspaceCards)
      .where(and(eq(workspaceCards.workspaceId, workspaceId), eq(workspaceCards.userId, userId)));
  }

  async source(
    workspaceId: number,
    id: string,
    userId: string,
  ): Promise<{ session: SessionDetail; target_message_id: string }> {
    const { db } = getDatabase();
    const existing = await db
      .select()
      .from(workspaceCards)
      .where(
        and(
          eq(workspaceCards.workspaceId, workspaceId),
          eq(workspaceCards.userId, userId),
          eq(workspaceCards.id, id),
        ),
      )
      .then((rows) => rows[0]);
    if (!existing) throw new CardNotFoundError();
    if (!existing.sourceSessionId || !existing.sourceMessageId)
      throw new CardSourceUnavailableError();
    const session = await new SessionService().sourceWindow({
      sessionId: existing.sourceSessionId,
      messageId: existing.sourceMessageId,
      userId,
      workspaceId,
    });
    return { session, target_message_id: existing.sourceMessageId };
  }

  async reorder(workspaceId: number, userId: string, cardIds: string[]): Promise<WorkspaceCard[]> {
    const { db } = getDatabase();
    return await db.transaction(async (tx) => {
      const collection = and(
        eq(workspaceCards.workspaceId, workspaceId),
        eq(workspaceCards.userId, userId),
      );
      const rows = await tx
        .select()
        .from(workspaceCards)
        .where(collection)
        .orderBy(asc(workspaceCards.position));
      const currentIds = new Set(rows.map((item) => item.id));
      if (
        cardIds.length !== rows.length ||
        new Set(cardIds).size !== cardIds.length ||
        cardIds.some((id) => !currentIds.has(id))
      )
        throw new Error("Invalid card order");
      const timestamp = now();
      for (const [index, id] of cardIds.entries()) {
        await tx
          .update(workspaceCards)
          .set({ position: -(index + 1), updatedAt: timestamp })
          .where(and(collection, eq(workspaceCards.id, id)));
      }
      for (const [index, id] of cardIds.entries()) {
        await tx
          .update(workspaceCards)
          .set({ position: index, updatedAt: timestamp })
          .where(and(collection, eq(workspaceCards.id, id)));
      }
      const reordered = await tx
        .select()
        .from(workspaceCards)
        .where(collection)
        .orderBy(asc(workspaceCards.position));
      return reordered.map(card);
    });
  }
}
