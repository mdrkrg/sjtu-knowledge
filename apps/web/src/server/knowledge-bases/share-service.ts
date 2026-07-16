import { and, eq } from "drizzle-orm";
import type { KnowledgeBaseShare, SharePermission } from "@/shared/contracts";
import { getDatabase } from "../db/client";
import {
  knowledgeBaseShares,
  organizationMembers,
  organizations,
  workspaceKnowledgeBases,
} from "../db/schema";

const share = (row: typeof knowledgeBaseShares.$inferSelect): KnowledgeBaseShare => ({
  id: row.id,
  knowledge_base_id: row.knowledgeBaseId,
  organization_id: row.organizationId,
  permission: row.permission,
  created_at: row.createdAt,
});
export class ShareService {
  private owner(knowledgeBaseId: string, actor: string) {
    const db = getDatabase().db;
    const kb = db
      .select()
      .from(workspaceKnowledgeBases)
      .where(eq(workspaceKnowledgeBases.id, knowledgeBaseId))
      .get();
    if (!kb) throw new Error(`Knowledge base not found: ${knowledgeBaseId}`);
    const org = db
      .select()
      .from(organizations)
      .where(eq(organizations.tenantId, kb.tenantId))
      .get();
    if (
      !org ||
      !db
        .select()
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.organizationId, org.id),
            eq(organizationMembers.userId, actor),
            eq(organizationMembers.role, "owner"),
          ),
        )
        .get()
    )
      throw new Error("Forbidden");
    return org;
  }
  list(knowledgeBaseId: string, actor: string): KnowledgeBaseShare[] {
    this.owner(knowledgeBaseId, actor);
    return getDatabase()
      .db.select()
      .from(knowledgeBaseShares)
      .where(eq(knowledgeBaseShares.knowledgeBaseId, knowledgeBaseId))
      .all()
      .map(share);
  }
  create(
    knowledgeBaseId: string,
    actor: string,
    organizationId: string,
    permission: SharePermission,
  ): KnowledgeBaseShare {
    this.owner(knowledgeBaseId, actor);
    const db = getDatabase().db;
    if (
      db
        .select()
        .from(knowledgeBaseShares)
        .where(
          and(
            eq(knowledgeBaseShares.knowledgeBaseId, knowledgeBaseId),
            eq(knowledgeBaseShares.organizationId, organizationId),
          ),
        )
        .get()
    )
      throw new Error("Share already exists");
    const row = {
      id: crypto.randomUUID(),
      knowledgeBaseId,
      organizationId,
      permission,
      createdAt: new Date().toISOString(),
    };
    db.insert(knowledgeBaseShares).values(row).run();
    return share(row);
  }
  update(
    knowledgeBaseId: string,
    shareId: string,
    actor: string,
    organizationId: string,
    permission: SharePermission,
  ): KnowledgeBaseShare {
    this.owner(knowledgeBaseId, actor);
    const db = getDatabase().db;
    const existing = db
      .select()
      .from(knowledgeBaseShares)
      .where(
        and(
          eq(knowledgeBaseShares.id, shareId),
          eq(knowledgeBaseShares.knowledgeBaseId, knowledgeBaseId),
        ),
      )
      .get();
    if (!existing) throw new Error(`Share not found: ${shareId}`);
    if (existing.organizationId !== organizationId) throw new Error("Invalid share organization");
    db.update(knowledgeBaseShares)
      .set({ permission })
      .where(eq(knowledgeBaseShares.id, shareId))
      .run();
    return share({ ...existing, permission });
  }
  delete(knowledgeBaseId: string, shareId: string, actor: string): void {
    this.owner(knowledgeBaseId, actor);
    const db = getDatabase().db;
    const existing = db
      .select()
      .from(knowledgeBaseShares)
      .where(
        and(
          eq(knowledgeBaseShares.id, shareId),
          eq(knowledgeBaseShares.knowledgeBaseId, knowledgeBaseId),
        ),
      )
      .get();
    if (!existing) throw new Error(`Share not found: ${shareId}`);
    db.delete(knowledgeBaseShares).where(eq(knowledgeBaseShares.id, shareId)).run();
  }
}
