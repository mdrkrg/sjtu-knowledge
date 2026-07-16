import { and, count, desc, eq } from "drizzle-orm";
import type {
  AnswerPart,
  ChatMessage,
  SessionDetail,
  SessionSummary,
  SourceReference,
} from "@/shared/contracts";
import { getDatabase } from "../db/client";
import { chatMessages, chatSessions, workspaces } from "../db/schema";

const now = (): string => new Date().toISOString();
const truncate = (value: string, length: number) => Array.from(value).slice(0, length).join("");
const summary = (row: typeof chatSessions.$inferSelect, messageCount: number): SessionSummary => ({
  id: row.id,
  workspace_id: String(row.workspaceId),
  title: row.title,
  workflow_id: row.workflowId as SessionSummary["workflow_id"],
  created_at: row.createdAt,
  updated_at: row.updatedAt,
  message_count: messageCount,
});
const message = (row: typeof chatMessages.$inferSelect): ChatMessage => ({
  id: row.id,
  role: row.role as ChatMessage["role"],
  parts: row.partsJson,
  references: row.referencesJson,
});

export class SessionService {
  private requireWorkspace(workspaceId: number): void {
    const { db } = getDatabase();
    if (
      !db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, workspaceId)).get()
    )
      throw new Error(`Workspace not found: ${workspaceId}`);
  }
  list(workspaceId: number): SessionSummary[] {
    this.requireWorkspace(workspaceId);
    const { db } = getDatabase();
    return db
      .select({ session: chatSessions, messageCount: count(chatMessages.id) })
      .from(chatSessions)
      .leftJoin(chatMessages, eq(chatMessages.sessionId, chatSessions.id))
      .where(eq(chatSessions.workspaceId, workspaceId))
      .groupBy(chatSessions.id)
      .orderBy(desc(chatSessions.updatedAt))
      .all()
      .map(({ session, messageCount }) => summary(session, messageCount));
  }
  create(
    workspaceId: number,
    title: string,
    workflowId: SessionSummary["workflow_id"],
  ): SessionDetail {
    this.requireWorkspace(workspaceId);
    const { db } = getDatabase();
    const timestamp = now();
    const id = crypto.randomUUID();
    db.insert(chatSessions)
      .values({
        id,
        workspaceId,
        title,
        workflowId,
        autoTitlePending: true,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
    return {
      id,
      workspace_id: String(workspaceId),
      title,
      workflow_id: workflowId,
      created_at: timestamp,
      updated_at: timestamp,
      message_count: 0,
      messages: [],
    };
  }
  get(id: string): SessionDetail {
    const { db } = getDatabase();
    const session = db.select().from(chatSessions).where(eq(chatSessions.id, id)).get();
    if (!session) throw new Error(`Session not found: ${id}`);
    const messages = db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.sessionId, id))
      .orderBy(chatMessages.createdAt)
      .all()
      .map(message);
    return { ...summary(session, messages.length), messages };
  }
  fork(sourceSessionId: string): SessionDetail {
    const { db } = getDatabase();
    return db.transaction(() => {
      const source = db
        .select()
        .from(chatSessions)
        .where(eq(chatSessions.id, sourceSessionId))
        .get();
      if (!source) throw new Error(`Session not found: ${sourceSessionId}`);
      const sourceMessages = db
        .select()
        .from(chatMessages)
        .where(eq(chatMessages.sessionId, sourceSessionId))
        .orderBy(chatMessages.createdAt)
        .all();
      const startedAt = Date.now();
      const id = crypto.randomUUID();
      const title = truncate(`Fork · ${source.title}`, 80);
      const finalTimestamp = new Date(startedAt + sourceMessages.length).toISOString();
      db.insert(chatSessions)
        .values({
          id,
          workspaceId: source.workspaceId,
          title,
          workflowId: source.workflowId,
          autoTitlePending: false,
          createdAt: finalTimestamp,
          updatedAt: finalTimestamp,
        })
        .run();
      const messages = sourceMessages.map((item, index) => {
        const copy = {
          ...item,
          id: crypto.randomUUID(),
          sessionId: id,
          createdAt: new Date(startedAt + index).toISOString(),
        };
        db.insert(chatMessages).values(copy).run();
        return message(copy);
      });
      return {
        id,
        workspace_id: String(source.workspaceId),
        title,
        workflow_id: source.workflowId as SessionSummary["workflow_id"],
        created_at: finalTimestamp,
        updated_at: finalTimestamp,
        message_count: messages.length,
        messages,
      };
    });
  }
  rename(id: string, title: string): SessionSummary {
    const { db } = getDatabase();
    const updatedAt = now();
    const session = db.transaction(() => {
      const found = db.select().from(chatSessions).where(eq(chatSessions.id, id)).get();
      if (!found) throw new Error(`Session not found: ${id}`);
      db.update(chatSessions)
        .set({ title, autoTitlePending: false, updatedAt })
        .where(eq(chatSessions.id, id))
        .run();
      return { ...found, title, autoTitlePending: false, updatedAt };
    });
    const messageCount =
      db
        .select({ count: count(chatMessages.id) })
        .from(chatMessages)
        .where(eq(chatMessages.sessionId, id))
        .get()?.count ?? 0;
    return summary(session, messageCount);
  }
  consumeAutoTitlePending(id: string): boolean {
    const { db } = getDatabase();
    if (!db.select({ id: chatSessions.id }).from(chatSessions).where(eq(chatSessions.id, id)).get())
      throw new Error(`Session not found: ${id}`);
    return (
      db
        .update(chatSessions)
        .set({ autoTitlePending: false })
        .where(and(eq(chatSessions.id, id), eq(chatSessions.autoTitlePending, true)))
        .run().changes === 1
    );
  }
  setGeneratedTitle(id: string, title: string): SessionSummary {
    const { db } = getDatabase();
    const found = db.select().from(chatSessions).where(eq(chatSessions.id, id)).get();
    if (!found) throw new Error(`Session not found: ${id}`);
    const value = truncate(title.replace(/\s+/g, " ").trim(), 80);
    if (!value)
      return summary(
        found,
        db
          .select({ count: count(chatMessages.id) })
          .from(chatMessages)
          .where(eq(chatMessages.sessionId, id))
          .get()?.count ?? 0,
      );
    const updatedAt = now();
    db.update(chatSessions)
      .set({ title: value, autoTitlePending: false, updatedAt })
      .where(eq(chatSessions.id, id))
      .run();
    return summary(
      { ...found, title: value, autoTitlePending: false, updatedAt },
      db
        .select({ count: count(chatMessages.id) })
        .from(chatMessages)
        .where(eq(chatMessages.sessionId, id))
        .get()?.count ?? 0,
    );
  }
  delete(id: string): void {
    const { db } = getDatabase();
    const result = db.delete(chatSessions).where(eq(chatSessions.id, id)).run();
    if (!result.changes) throw new Error(`Session not found: ${id}`);
  }
  messages(id: string, limit?: number): ChatMessage[] {
    const { db } = getDatabase();
    return db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.sessionId, id))
      .orderBy(desc(chatMessages.createdAt))
      .all()
      .slice(0, limit)
      .reverse()
      .map(message);
  }
  addMessage(
    id: string,
    role: ChatMessage["role"],
    parts: AnswerPart[],
    references: SourceReference[],
  ): ChatMessage {
    const { db } = getDatabase();
    const timestamp = now();
    const messageId = crypto.randomUUID();
    return db.transaction(() => {
      if (
        !db.select({ id: chatSessions.id }).from(chatSessions).where(eq(chatSessions.id, id)).get()
      )
        throw new Error(`Session not found: ${id}`);
      db.insert(chatMessages)
        .values({
          id: messageId,
          sessionId: id,
          role,
          partsJson: parts,
          referencesJson: references,
          createdAt: timestamp,
        })
        .run();
      db.update(chatSessions).set({ updatedAt: timestamp }).where(eq(chatSessions.id, id)).run();
      return { id: messageId, role, parts, references };
    });
  }
}
