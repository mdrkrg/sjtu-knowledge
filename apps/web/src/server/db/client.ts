import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";

export interface DatabaseConnection {
  sqlite: Database.Database;
  db: BetterSQLite3Database<typeof schema>;
}

let connection: DatabaseConnection | undefined;

export function getDatabase(): DatabaseConnection {
  if (connection) return connection;
  const databasePath = process.env.DATABASE_PATH ?? "./data/sjtu-knowledge.db";
  mkdirSync(path.dirname(databasePath), { recursive: true });
  const sqlite = new Database(databasePath);
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  connection = { sqlite, db: drizzle(sqlite, { schema }) };
  return connection;
}

export function closeDatabase(): void {
  connection?.sqlite.close();
  connection = undefined;
}
