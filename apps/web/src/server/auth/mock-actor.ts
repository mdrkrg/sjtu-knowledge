import { eq } from "drizzle-orm";
import { getDatabase } from "../db/client";
import { mockUsers } from "../db/schema";

const seeds = [
  {
    id: "mock-user-owner",
    username: "owner",
    email: "owner@example.com",
    avatar: null,
    homeTenantId: 10000,
  },
  {
    id: "mock-user-alice",
    username: "alice",
    email: "alice@example.com",
    avatar: null,
    homeTenantId: 20001,
  },
  {
    id: "mock-user-bob",
    username: "bob",
    email: "bob@example.com",
    avatar: null,
    homeTenantId: 20002,
  },
] as const;
export const ensureMockUsers = (): void => {
  const { db } = getDatabase();
  for (const seed of seeds) {
    if (!db.select({ id: mockUsers.id }).from(mockUsers).where(eq(mockUsers.id, seed.id)).get())
      db.insert(mockUsers).values(seed).run();
  }
};
export const mockActor = (request: Request): string => {
  ensureMockUsers();
  const id = request.headers.get("X-Mock-User-ID") ?? "mock-user-owner";
  if (!getDatabase().db.select().from(mockUsers).where(eq(mockUsers.id, id)).get())
    throw new Error(`User not found: ${id}`);
  return id;
};
