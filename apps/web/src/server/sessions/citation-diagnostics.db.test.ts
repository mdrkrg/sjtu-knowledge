import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDatabase, getDatabase } from "../db/client";
import { SessionService } from "./service";

const environmentKeys = [
  "DATABASE_URL",
  "TEST_DATABASE_URL",
  "APP_SESSION_ENCRYPTION_KEY",
  "APP_PUBLIC_ORIGIN",
  "NODE_ENV",
] as const;

const workspaceId = 1;
const userId = "user-citation-diagnostics";

let previousEnvironment: Partial<Record<(typeof environmentKeys)[number], string | undefined>>;

beforeEach(async () => {
  previousEnvironment = Object.fromEntries(environmentKeys.map((key) => [key, process.env[key]]));
  if (!process.env.TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL is required");
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  process.env.APP_SESSION_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
  process.env.APP_PUBLIC_ORIGIN = "http://localhost:3000";
  process.env.NODE_ENV = "test";
  const { db } = getDatabase();
  await db.execute(
    "TRUNCATE TABLE chat_retrieval_snapshots, chat_messages, chat_turns, chat_sessions, chat_session_bootstraps",
  );
});

afterEach(async () => {
  try {
    await closeDatabase();
  } finally {
    for (const key of environmentKeys) {
      const value = previousEnvironment[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

async function completeTurnWith(
  citationStatus: "complete" | "degraded",
  citationDiagnostics: Parameters<SessionService["completeTurn"]>[4],
) {
  const sessions = new SessionService();
  const session = await sessions.create(workspaceId, userId, "diagnostics", "blank");
  const turn = await sessions.beginTurn(
    session.id,
    userId,
    workspaceId,
    crypto.randomUUID(),
    "question",
  );
  const assistant = await sessions.completeTurn(
    turn.turnId,
    [{ type: "text", text: "answer" }],
    [],
    citationStatus,
    citationDiagnostics,
    [],
  );
  const persisted = await sessions.messages(session.id, userId);
  return { assistant, persisted: persisted.find((item) => item.role === "assistant") };
}

describe("citation diagnostics persistence", () => {
  it("keeps the neutral noLocatableUnits flag through the JSONB round trip", async () => {
    const { assistant, persisted } = await completeTurnWith("complete", {
      malformedTagCount: 0,
      unknownIdCount: 0,
      duplicateIdCount: 0,
      unboundTagCount: 0,
      missingCitationCount: 0,
      noLocatableUnits: true,
    });

    expect(assistant?.citation_status).toBe("complete");
    expect(assistant?.citation_diagnostics?.noLocatableUnits).toBe(true);
    expect(persisted?.citation_status).toBe("complete");
    expect(persisted?.citation_diagnostics?.noLocatableUnits).toBe(true);
  });

  it("keeps a degraded turn's counters without the neutral flag", async () => {
    const { assistant, persisted } = await completeTurnWith("degraded", {
      malformedTagCount: 0,
      unknownIdCount: 0,
      duplicateIdCount: 0,
      unboundTagCount: 0,
      missingCitationCount: 1,
    });

    expect(assistant?.citation_status).toBe("degraded");
    expect(assistant?.citation_diagnostics?.missingCitationCount).toBe(1);
    expect(assistant?.citation_diagnostics?.noLocatableUnits).toBeUndefined();
    expect(persisted?.citation_diagnostics?.missingCitationCount).toBe(1);
    expect(persisted?.citation_diagnostics?.noLocatableUnits).toBeUndefined();
  });

  it("leaves the diagnostics column empty when the turn has none", async () => {
    const { assistant, persisted } = await completeTurnWith("complete", undefined);

    expect(assistant?.citation_status).toBe("complete");
    expect(assistant?.citation_diagnostics).toBeUndefined();
    expect(persisted?.citation_diagnostics).toBeUndefined();
  });
});
