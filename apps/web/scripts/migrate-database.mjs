import "./load-env.mjs";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");

const pool = new Pool({ connectionString: databaseUrl });

try {
  await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
  process.stdout.write(`${JSON.stringify({ event: "database.migrations_applied" })}\n`);
} finally {
  await pool.end();
}
