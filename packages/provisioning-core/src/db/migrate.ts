import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";

const STATEMENT_SEPARATOR = "--> statement-breakpoint";

/**
 * The files that still need to be applied, in lexical order. Pure helper so
 * the runner's selection logic is unit testable without a database.
 */
export function planPendingMigrations(
  files: readonly string[],
  applied: ReadonlySet<string>,
): string[] {
  return files.filter((name) => !applied.has(name)).sort();
}

function loadStatements(migrationsDir: string, file: string): string[] {
  return readFileSync(join(migrationsDir, file), "utf8")
    .split(STATEMENT_SEPARATOR)
    .map((statement) => statement.trim())
    .filter((statement) => statement !== "");
}

/**
 * Apply every pending drizzle migration under migrationsDir, one file per
 * transaction, and record each file in the drizzle_migrations table. Returns
 * the names of the files that were applied by this run.
 */
export async function runMigrations(databaseUrl: string, migrationsDir: string): Promise<string[]> {
  const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  try {
    await sql`create table if not exists drizzle_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    )`;
    const rows = await sql<{ name: string }[]>`select name from drizzle_migrations`;
    const applied = new Set(rows.map((row) => row.name));
    const files = readdirSync(migrationsDir).filter((name) => name.endsWith(".sql"));
    const pending = planPendingMigrations(files, applied);
    for (const file of pending) {
      const statements = loadStatements(migrationsDir, file);
      await sql.begin(async (tx) => {
        for (const statement of statements) {
          await tx.unsafe(statement);
        }
        await tx`insert into drizzle_migrations (name) values (${file})`;
      });
    }
    return pending;
  } finally {
    await sql.end();
  }
}
