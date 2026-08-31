import { Pool } from "pg";
import { LtiHandoffError } from "./errors";

const ROUTE_SQL =
  "SELECT tenant_id FROM grants WHERE lti_context_id = $1 AND tenant_id IS NOT NULL";
const POOL_MAX = 2;
const TIMEOUT_MS = 3_000;

let pool: Pool | undefined;

function getPool(): Pool {
  if (!pool) {
    const databaseUrl = process.env.PROVISIONING_DATABASE_URL;
    if (!databaseUrl) {
      throw new LtiHandoffError(
        "lti_misconfigured",
        "PROVISIONING_DATABASE_URL must be configured",
      );
    }
    pool = new Pool({
      connectionString: databaseUrl,
      max: POOL_MAX,
      connectionTimeoutMillis: TIMEOUT_MS,
      statement_timeout: TIMEOUT_MS,
    });
  }
  return pool;
}

export async function lookupTenantIdByContextId(contextId: string): Promise<string | null> {
  if (!contextId) return null;
  try {
    const result = await getPool().query<{ tenant_id: string }>(ROUTE_SQL, [contextId]);
    return result.rows[0]?.tenant_id ?? null;
  } catch (error) {
    if (error instanceof LtiHandoffError) throw error;
    throw new LtiHandoffError(
      "lti_provider_unavailable",
      `provisioning routing query failed: ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
}

export async function closeProvisioningRouting(): Promise<void> {
  const current = pool;
  pool = undefined;
  await current?.end();
}
