import { asc, eq, sql } from "drizzle-orm";
import type { WorkspaceSummary } from "@/shared/contracts";
import { getDatabase } from "../db/client";
import { workspaces } from "../db/schema";

const now = (): string => new Date().toISOString();
const codePoints = (value: string) => Array.from(value).length;
const summary = (row: typeof workspaces.$inferSelect): WorkspaceSummary => ({
  id: row.id,
  name: row.name,
  created_at: row.createdAt,
  updated_at: row.updatedAt,
});

export class WorkspaceService {
  list(): WorkspaceSummary[] {
    const { db } = getDatabase();
    return db.select().from(workspaces).orderBy(asc(workspaces.createdAt)).all().map(summary);
  }

  create(name: string): WorkspaceSummary {
    const value = name.trim();
    if (!value || codePoints(value) > 60) throw new Error("Invalid workspace name");
    const { db } = getDatabase();
    return db.transaction(() => {
      const duplicate = db
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(sql`lower(${workspaces.name}) = lower(${value})`)
        .get();
      if (duplicate) throw new Error("Workspace name already exists");
      const id = crypto.randomUUID();
      const timestamp = now();
      db.insert(workspaces)
        .values({ id, name: value, createdAt: timestamp, updatedAt: timestamp })
        .run();
      return { id, name: value, created_at: timestamp, updated_at: timestamp };
    });
  }

  rename(id: string, name: string): WorkspaceSummary {
    const value = name.trim();
    if (!value || codePoints(value) > 60) throw new Error("Invalid workspace name");
    const { db } = getDatabase();
    return db.transaction(() => {
      const existing = db.select().from(workspaces).where(eq(workspaces.id, id)).get();
      if (!existing) throw new Error(`Workspace not found: ${id}`);
      const duplicate = db
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(sql`lower(${workspaces.name}) = lower(${value})`)
        .get();
      if (duplicate && duplicate.id !== id) throw new Error("Workspace name already exists");
      const updatedAt = now();
      db.update(workspaces).set({ name: value, updatedAt }).where(eq(workspaces.id, id)).run();
      return { id, name: value, created_at: existing.createdAt, updated_at: updatedAt };
    });
  }

  delete(id: string): void {
    const { db } = getDatabase();
    db.transaction(() => {
      const existing = db
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(eq(workspaces.id, id))
        .get();
      if (!existing) throw new Error(`Workspace not found: ${id}`);
      const total = db.select({ count: sql<number>`count(*)` }).from(workspaces).get()?.count ?? 0;
      if (total <= 1) throw new Error("Cannot delete the last workspace");
      db.delete(workspaces).where(eq(workspaces.id, id)).run();
    });
  }
}
