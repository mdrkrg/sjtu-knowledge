import { asc, eq, sql } from "drizzle-orm";
import type { WorkspaceCard } from "@/shared/contracts";
import { getDatabase } from "../db/client";
import { workspaceCards, workspaces } from "../db/schema";

const now = (): string => new Date().toISOString();
const codePoints = (value: string) => Array.from(value).length;
const card = (row: typeof workspaceCards.$inferSelect): WorkspaceCard => ({
  id: row.id,
  workspace_id: String(row.workspaceId),
  content: row.content,
  position: row.position,
  created_at: row.createdAt,
  updated_at: row.updatedAt,
});

export class CardService {
  private requireWorkspace(workspaceId: number): void {
    const { db } = getDatabase();
    if (
      !db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, workspaceId)).get()
    )
      throw new Error(`Workspace not found: ${workspaceId}`);
  }

  list(workspaceId: number): WorkspaceCard[] {
    this.requireWorkspace(workspaceId);
    const { db } = getDatabase();
    return db
      .select()
      .from(workspaceCards)
      .where(eq(workspaceCards.workspaceId, workspaceId))
      .orderBy(asc(workspaceCards.position))
      .all()
      .map(card);
  }

  create(workspaceId: number, content: string): WorkspaceCard {
    const value = content.trim();
    if (!value || codePoints(value) > 5000) throw new Error("Invalid card content");
    const { db } = getDatabase();
    return db.transaction(() => {
      this.requireWorkspace(workspaceId);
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
        })
        .run();
      return {
        id,
        workspace_id: String(workspaceId),
        content: value,
        position,
        created_at: timestamp,
        updated_at: timestamp,
      };
    });
  }

  reorder(workspaceId: number, cardIds: string[]): WorkspaceCard[] {
    const { db } = getDatabase();
    return db.transaction(() => {
      this.requireWorkspace(workspaceId);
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
          .where(eq(workspaceCards.id, id))
          .run();
      for (const [index, id] of cardIds.entries())
        db.update(workspaceCards)
          .set({ position: index, updatedAt: timestamp })
          .where(eq(workspaceCards.id, id))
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
