import process from "node:process";
import pg from "pg";

const databaseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL or DATABASE_URL is required");

const timeoutMs = 30_000;
const deadline = Date.now() + timeoutMs;
let lastError;

while (Date.now() < deadline) {
  const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 1_000 });
  try {
    await client.connect();
    await client.query("SELECT 1");
    await client.end();
    process.stdout.write(`${JSON.stringify({ event: "database.ready" })}\n`);
    process.exit(0);
  } catch (error) {
    lastError = error;
    await client.end().catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

throw new Error(
  `PostgreSQL did not become ready within ${timeoutMs}ms: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
);
