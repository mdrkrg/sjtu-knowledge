import { and, asc, eq, sql } from "drizzle-orm";
import type {
  MockUserSummary,
  OrganizationMember,
  OrganizationMemberRole,
} from "@/shared/contracts";
import { getDatabase } from "../db/client";
import {
  knowledgeBaseShares,
  mockUsers,
  organizationMembers,
  organizations,
  workspaceKnowledgeBases,
} from "../db/schema";

const now = () => new Date().toISOString();
const user = (row: typeof mockUsers.$inferSelect): MockUserSummary => ({
  id: row.id,
  username: row.username,
  email: row.email,
  avatar: row.avatar,
  tenant_id: row.homeTenantId,
});
export class OrganizationService {
  private organization(id: string) {
    const row = getDatabase().db.select().from(organizations).where(eq(organizations.id, id)).get();
    if (!row) throw new Error(`Organization not found: ${id}`);
    return row;
  }
  private role(id: string, actor: string): OrganizationMemberRole {
    const row = getDatabase()
      .db.select()
      .from(organizationMembers)
      .where(and(eq(organizationMembers.organizationId, id), eq(organizationMembers.userId, actor)))
      .get();
    if (!row) throw new Error(`Organization not found: ${id}`);
    return row.role;
  }
  private owner(id: string, actor: string): void {
    if (this.role(id, actor) !== "owner") throw new Error("Forbidden");
  }
  search(id: string, actor: string, query: string, limit = 10): MockUserSummary[] {
    this.role(id, actor);
    if (!query.trim()) return [];
    const db = getDatabase().db;
    const pattern = `%${query.toLowerCase()}%`;
    return db
      .select()
      .from(mockUsers)
      .where(
        sql`(lower(${mockUsers.username}) like ${pattern} or lower(${mockUsers.email}) like ${pattern}) and not exists (select 1 from ${organizationMembers} where ${organizationMembers.organizationId} = ${id} and ${organizationMembers.userId} = ${mockUsers.id})`,
      )
      .limit(Math.min(Math.max(limit, 1), 50))
      .all()
      .map(user);
  }
  list(id: string, actor: string): OrganizationMember[] {
    this.role(id, actor);
    const db = getDatabase().db;
    return db
      .select({ member: organizationMembers, user: mockUsers })
      .from(organizationMembers)
      .innerJoin(mockUsers, eq(mockUsers.id, organizationMembers.userId))
      .where(eq(organizationMembers.organizationId, id))
      .orderBy(asc(organizationMembers.joinedAt))
      .all()
      .map(({ member, user: row }) => ({
        ...user(row),
        organization_id: member.organizationId,
        user_id: member.userId,
        role: member.role,
        joined_at: member.joinedAt,
      }));
  }
  invite(
    id: string,
    actor: string,
    userId: string,
    role: Exclude<OrganizationMemberRole, "owner">,
  ): OrganizationMember {
    const db = getDatabase().db;
    return db.transaction(() => {
      this.organization(id);
      this.owner(id, actor);
      const target = db.select().from(mockUsers).where(eq(mockUsers.id, userId)).get();
      if (!target) throw new Error(`User not found: ${userId}`);
      if (
        db
          .select()
          .from(organizationMembers)
          .where(
            and(eq(organizationMembers.organizationId, id), eq(organizationMembers.userId, userId)),
          )
          .get()
      )
        throw new Error("Member already exists");
      const joinedAt = now();
      db.insert(organizationMembers)
        .values({ id: crypto.randomUUID(), organizationId: id, userId, role, joinedAt })
        .run();
      for (const kb of db
        .select()
        .from(workspaceKnowledgeBases)
        .where(eq(workspaceKnowledgeBases.tenantId, this.organization(id).tenantId))
        .all())
        db.insert(knowledgeBaseShares)
          .values({
            id: crypto.randomUUID(),
            knowledgeBaseId: kb.id,
            organizationId: id,
            permission: role,
            createdAt: joinedAt,
          })
          .run();
      return { ...user(target), organization_id: id, user_id: userId, role, joined_at: joinedAt };
    });
  }
  update(
    id: string,
    actor: string,
    userId: string,
    role: Exclude<OrganizationMemberRole, "owner">,
  ): void {
    const db = getDatabase().db;
    db.transaction(() => {
      this.owner(id, actor);
      const member = db
        .select()
        .from(organizationMembers)
        .where(
          and(eq(organizationMembers.organizationId, id), eq(organizationMembers.userId, userId)),
        )
        .get();
      if (!member) throw new Error(`Member not found: ${userId}`);
      if (member.role === "owner") throw new Error("Cannot modify owner");
      db.update(organizationMembers)
        .set({ role })
        .where(eq(organizationMembers.id, member.id))
        .run();
      for (const kb of db
        .select()
        .from(workspaceKnowledgeBases)
        .where(eq(workspaceKnowledgeBases.tenantId, this.organization(id).tenantId))
        .all())
        db.update(knowledgeBaseShares)
          .set({ permission: role })
          .where(
            and(
              eq(knowledgeBaseShares.knowledgeBaseId, kb.id),
              eq(knowledgeBaseShares.organizationId, id),
            ),
          )
          .run();
    });
  }
  remove(id: string, actor: string, userId: string): void {
    const db = getDatabase().db;
    db.transaction(() => {
      this.owner(id, actor);
      const member = db
        .select()
        .from(organizationMembers)
        .where(
          and(eq(organizationMembers.organizationId, id), eq(organizationMembers.userId, userId)),
        )
        .get();
      if (!member) throw new Error(`Member not found: ${userId}`);
      if (member.role === "owner") throw new Error("Cannot remove owner");
      db.delete(organizationMembers).where(eq(organizationMembers.id, member.id)).run();
      db.delete(knowledgeBaseShares).where(eq(knowledgeBaseShares.organizationId, id)).run();
    });
  }
}
