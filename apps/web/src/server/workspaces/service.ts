import { asc, eq, sql } from "drizzle-orm";
import type { Tenant } from "@/shared/contracts";
import { ensureMockUsers } from "../auth/mock-actor";
import { getDatabase } from "../db/client";
import {
  knowledgeBaseShares,
  mockUsers,
  organizationMembers,
  organizations,
  workspaceKnowledgeBases,
  workspaces,
} from "../db/schema";

const now = (): string => new Date().toISOString();
const codePoints = (value: string) => Array.from(value).length;
const validName = (value: string): string => {
  const trimmed = value.trim();
  if (!trimmed || codePoints(trimmed) > 60) throw new Error("Invalid workspace name");
  return trimmed;
};
const tenant = (row: typeof workspaces.$inferSelect): Tenant => ({
  id: row.id,
  name: row.name,
  description: row.description,
  status: "active",
  created_at: row.createdAt,
  updated_at: row.updatedAt,
});

export class WorkspaceService {
  list(actor = "mock-user-owner"): Tenant[] {
    const { db } = getDatabase();
    return db
      .select({ workspace: workspaces })
      .from(workspaces)
      .innerJoin(organizations, eq(organizations.tenantId, workspaces.id))
      .innerJoin(organizationMembers, eq(organizationMembers.organizationId, organizations.id))
      .where(eq(organizationMembers.userId, actor))
      .orderBy(asc(workspaces.createdAt))
      .all()
      .map(({ workspace }) => tenant(workspace));
  }

  get(id: number, actor = "mock-user-owner"): Tenant {
    const found = this.member(id, actor);
    return tenant(found.workspace);
  }

  create(name: string, description = "", actor = "mock-user-owner"): Tenant {
    const value = validName(name);
    ensureMockUsers();
    const { db } = getDatabase();
    return db.transaction(() => {
      this.requireUser(actor);
      const duplicate = db
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(sql`lower(${workspaces.name}) = lower(${value})`)
        .get();
      if (duplicate) throw new Error("Workspace name already exists");
      const timestamp = now();
      const id =
        db
          .select({ next: sql<number>`coalesce(max(${workspaces.id}), 10000) + 1` })
          .from(workspaces)
          .get()?.next ?? 10001;
      const record = {
        id,
        name: value,
        description: description.trim(),
        status: "active",
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      db.insert(workspaces).values(record).run();
      const organizationId = `org-${id}`;
      db.insert(organizations)
        .values({
          id: organizationId,
          tenantId: id,
          name: value,
          description: record.description,
          ownerId: actor,
          createdAt: timestamp,
          updatedAt: timestamp,
        })
        .run();
      db.insert(organizationMembers)
        .values({
          id: crypto.randomUUID(),
          organizationId,
          userId: actor,
          role: "owner",
          joinedAt: timestamp,
        })
        .run();
      this.createKnowledgeBase(id, value);
      return tenant(record);
    });
  }

  update(
    id: number,
    input: { name?: string; description?: string },
    actor = "mock-user-owner",
  ): Tenant {
    const { db } = getDatabase();
    return db.transaction(() => {
      const { workspace } = this.member(id, actor, "owner");
      const name = input.name === undefined ? workspace.name : validName(input.name);
      if (name !== workspace.name) {
        const duplicate = db
          .select({ id: workspaces.id })
          .from(workspaces)
          .where(sql`lower(${workspaces.name}) = lower(${name})`)
          .get();
        if (duplicate && duplicate.id !== id) throw new Error("Workspace name already exists");
      }
      const description =
        input.description === undefined ? workspace.description : input.description.trim();
      const updatedAt = now();
      db.update(workspaces)
        .set({ name, description, updatedAt })
        .where(eq(workspaces.id, id))
        .run();
      db.update(organizations)
        .set({ name, description, updatedAt })
        .where(eq(organizations.tenantId, id))
        .run();
      db.update(workspaceKnowledgeBases)
        .set({ name, updatedAt })
        .where(eq(workspaceKnowledgeBases.tenantId, id))
        .run();
      return {
        id,
        name,
        description,
        status: "active",
        created_at: workspace.createdAt,
        updated_at: updatedAt,
      };
    });
  }

  delete(id: number, actor = "mock-user-owner"): void {
    const { db } = getDatabase();
    db.transaction(() => {
      this.member(id, actor, "owner");
      const total = db.select({ count: sql<number>`count(*)` }).from(workspaces).get()?.count ?? 0;
      if (total <= 1) throw new Error("Cannot delete the last workspace");
      db.delete(workspaces).where(eq(workspaces.id, id)).run();
    });
  }

  createKnowledgeBase(tenantId: number, name: string): string {
    const { db } = getDatabase();
    const id = `kb-${tenantId}`;
    const timestamp = now();
    db.insert(workspaceKnowledgeBases)
      .values({ id, tenantId, name, createdAt: timestamp, updatedAt: timestamp })
      .run();
    const organizationId = `org-${tenantId}`;
    for (const member of db
      .select()
      .from(organizationMembers)
      .where(eq(organizationMembers.organizationId, organizationId))
      .all()) {
      if (member.role !== "owner")
        db.insert(knowledgeBaseShares)
          .values({
            id: crypto.randomUUID(),
            knowledgeBaseId: id,
            organizationId,
            permission: member.role,
            createdAt: timestamp,
          })
          .run();
    }
    return id;
  }

  private requireUser(actor: string): void {
    if (!getDatabase().db.select().from(mockUsers).where(eq(mockUsers.id, actor)).get())
      throw new Error(`User not found: ${actor}`);
  }
  private member(
    id: number,
    actor: string,
    required?: "owner" | "editor",
  ): { workspace: typeof workspaces.$inferSelect; role: "owner" | "editor" | "viewer" } {
    const { db } = getDatabase();
    const found = db
      .select({ workspace: workspaces, role: organizationMembers.role })
      .from(workspaces)
      .innerJoin(organizations, eq(organizations.tenantId, workspaces.id))
      .innerJoin(organizationMembers, eq(organizationMembers.organizationId, organizations.id))
      .where(sql`${workspaces.id} = ${id} and ${organizationMembers.userId} = ${actor}`)
      .get();
    if (!found) throw new Error(`Workspace not found: ${id}`);
    if (required === "owner" && found.role !== "owner") throw new Error("Forbidden");
    if (required === "editor" && found.role === "viewer") throw new Error("Forbidden");
    return found;
  }
}
