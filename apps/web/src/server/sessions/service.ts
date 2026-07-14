import { count, desc, eq } from "drizzle-orm";
import type {
  AnswerPart,
  ChatMessage,
  SessionDetail,
  SessionSummary,
  SourceReference,
} from "@/shared/contracts";
import { getDatabase } from "../db/client";
import { chatMessages, chatSessions } from "../db/schema";

const now = (): string => new Date().toISOString();
const summary = (row: typeof chatSessions.$inferSelect, messageCount: number): SessionSummary => ({
  id: row.id,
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
  list(): SessionSummary[] {
    const { db } = getDatabase();
    return db
      .select({ session: chatSessions, messageCount: count(chatMessages.id) })
      .from(chatSessions)
      .leftJoin(chatMessages, eq(chatMessages.sessionId, chatSessions.id))
      .groupBy(chatSessions.id)
      .orderBy(desc(chatSessions.updatedAt))
      .all()
      .map(({ session, messageCount }) => summary(session, messageCount));
  }
  create(title: string, workflowId: SessionSummary["workflow_id"]): SessionDetail {
    const { db } = getDatabase();
    const timestamp = now();
    const id = crypto.randomUUID();
    db.insert(chatSessions)
      .values({ id, title, workflowId, createdAt: timestamp, updatedAt: timestamp })
      .run();
    return {
      id,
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
  rename(id: string, title: string): SessionSummary {
    const { db } = getDatabase();
    const updatedAt = now();
    const session = db.transaction(() => {
      const found = db.select().from(chatSessions).where(eq(chatSessions.id, id)).get();
      if (!found) throw new Error(`Session not found: ${id}`);
      db.update(chatSessions).set({ title, updatedAt }).where(eq(chatSessions.id, id)).run();
      return { ...found, title, updatedAt };
    });
    const messageCount =
      db
        .select({ count: count(chatMessages.id) })
        .from(chatMessages)
        .where(eq(chatMessages.sessionId, id))
        .get()?.count ?? 0;
    return summary(session, messageCount);
  }
  delete(id: string): void {
    const { db } = getDatabase();
    const result = db.delete(chatSessions).where(eq(chatSessions.id, id)).run();
    if (!result.changes) throw new Error(`Session not found: ${id}`);
  }
  messages(id: string, limit?: number): ChatMessage[] {
    const { db } = getDatabase();
    const rows = db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.sessionId, id))
      .orderBy(desc(chatMessages.createdAt))
      .all();
    return rows.slice(0, limit).reverse().map(message);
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
