import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres, { type Sql } from "postgres";
import * as schema from "./schema";

export type PortalDatabase = PostgresJsDatabase<typeof schema>;
export interface PortalDatabaseConnection {
  sql: Sql;
  db: PortalDatabase;
}

let connection: PortalDatabaseConnection | undefined;

export function getDatabase(): PortalDatabase {
  if (connection) return connection.db;
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required");
  const sql = postgres(databaseUrl);
  const db = drizzle(sql, { schema });
  connection = { sql, db };
  return db;
}

export async function closeDatabase(): Promise<void> {
  await connection?.sql.end();
  connection = undefined;
}
