import { Client } from "pg";
import { assertPortalSandboxDatabase } from "./portal-config.ts";

/** Acquire the session lock before builds/migrations; the caller owns the returned client. */
export async function lockPortalDatabase(databaseUrl: string): Promise<Client> {
  assertPortalSandboxDatabase(databaseUrl);
  const client = new Client({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 5000,
    query_timeout: 15_000,
    statement_timeout: 15_000,
  });
  await client.connect();
  try {
    const result = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(hashtext('portal-dev-sandbox')) AS locked",
    );
    if (!result.rows[0]?.locked)
      throw new Error("Another Portal sandbox already owns this database");
    return client;
  } catch (error) {
    await client.end();
    throw error;
  }
}
