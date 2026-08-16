import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type AppDatabase = NodePgDatabase<typeof schema>;

export interface DatabaseConnection {
  pool: Pool;
  db: AppDatabase;
}

let connection: DatabaseConnection | undefined;

export function getDatabase(): DatabaseConnection {
  if (connection) return connection;
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required");
  const pool = new Pool({ connectionString: databaseUrl });
  connection = { pool, db: drizzle(pool, { schema }) };
  return connection;
}

export async function closeDatabase(): Promise<void> {
  await connection?.pool.end();
  connection = undefined;
}
