import { rmSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { retrieve } from "./chat/retrieval";
import { type ChatProvider, ChatService } from "./chat/service";
import { closeDatabase, getDatabase } from "./db/client";
import { zookeeperDocument } from "./documents/catalog";
import { SessionService } from "./sessions/service";

let path = "";
afterEach(() => {
  closeDatabase();
  if (path) rmSync(path, { force: true });
  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_MODEL;
});
const useDatabase = (): void => {
  path = `/tmp/sjtu-${crypto.randomUUID()}.db`;
  process.env.DATABASE_PATH = path;
  const { sqlite } = getDatabase();
  sqlite.exec(
    "CREATE TABLE chat_sessions (id text primary key, title text not null, workflow_id text not null, created_at text not null, updated_at text not null); CREATE TABLE chat_messages (id text primary key, session_id text not null references chat_sessions(id) on delete cascade, role text not null, parts_json text not null, references_json text not null, created_at text not null); CREATE INDEX ix_chat_messages_session_created ON chat_messages(session_id, created_at);",
  );
};

describe("server domain", () => {
  it("preserves document ordering and retrieval spans", () => {
    expect(
      zookeeperDocument.sections.findIndex((item) => item.id === "zookeeper-abstract"),
    ).toBeLessThan(
      zookeeperDocument.sections.findIndex((item) => item.id === "zookeeper-1-introduction"),
    );
    for (const chunk of retrieve("coordination processes", ["zookeeper"])) {
      const section = zookeeperDocument.sections.find((item) => item.id === chunk.sectionId);
      expect(section).toBeDefined();
      expect(section?.markdown.slice(chunk.start, chunk.end)).toBe(chunk.text);
    }
  });
  it("persists session lifecycle and cascades messages", () => {
    useDatabase();
    const service = new SessionService();
    const created = service.create("A", "blank");
    service.addMessage(created.id, "user", [{ type: "text", text: "Hi" }], []);
    expect(service.rename(created.id, "B").title).toBe("B");
    service.delete(created.id);
    expect(() => service.get(created.id)).toThrow(`Session not found: ${created.id}`);
  });
  it("persists users before configuration errors", async () => {
    useDatabase();
    const sessions = new SessionService();
    const session = sessions.create("A", "blank");
    const events = [];
    for await (const event of new ChatService().streamAnswer(session.id, "What is ZooKeeper?", [
      "zookeeper",
    ]))
      events.push(event);
    expect(events.map((event) => event.name)).toEqual(["start", "error"]);
    expect(events[1].data.code).toBe("configuration_error");
    expect(sessions.get(session.id).messages.map((item) => item.role)).toEqual(["user"]);
  });
  it("parses legal citations and rejects invalid ids", () => {
    const chunks = [
      {
        documentId: "zookeeper",
        sectionId: "zookeeper-abstract",
        text: "ZooKeeper coordinates systems.",
        start: 12,
        end: 42,
        score: 1,
      },
    ];
    const parsed = new ChatService().parseAnswer(
      'The literal text [1] is not a citation. ZooKeeper coordinates systems.<cite id="1"/>',
      chunks,
    );
    expect(parsed.parts[0]).toEqual({
      type: "text",
      text: "The literal text [1] is not a citation.",
    });
    expect(() => new ChatService().parseAnswer('Wrong<cite id="0"/>', chunks)).toThrow();
    expect(() => new ChatService().parseAnswer('Wrong<cite id="2"/>', chunks)).toThrow();
  });
  it("streams a fake provider response", async () => {
    useDatabase();
    process.env.OPENAI_API_KEY = "fake";
    process.env.OPENAI_MODEL = "fake";
    const sessions = new SessionService();
    const session = sessions.create("A", "blank");
    const provider: ChatProvider = {
      chat: {
        completions: {
          create: async () => ({
            async *[Symbol.asyncIterator]() {
              yield {
                choices: [{ delta: { content: 'ZooKeeper coordinates systems.<cite id="1"/>' } }],
              };
            },
          }),
        },
      },
    };
    const events = [];
    for await (const event of new ChatService(sessions, provider).streamAnswer(
      session.id,
      "ZooKeeper",
      ["zookeeper"],
    ))
      events.push(event);
    expect(events.at(-1)?.name).toBe("complete");
  });
});
