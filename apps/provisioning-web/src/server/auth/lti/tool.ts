import { createPublicKey } from "node:crypto";
import type { LTIClient, LTIStorage } from "@lti-tool/core";
import { LTITool } from "@lti-tool/core";
import { PostgresStorage } from "@lti-tool/postgresql";
import { importPKCS8, importSPKI } from "jose";
import { purgeExpiredPortalAuth } from "@/server/auth/session";
import { withClientScopedLaunchConfig } from "./client-scoped-storage";
import { type LtiPortalConfig, loadLtiPortalConfig } from "./config";
import { isUniqueViolation, type LtiRuntime } from "./launch-flow";

/**
 * Composition root for the portal's LTI 1.3 tool. Storage tables live in the
 * shared provisioning database (migration 0005); the adapter's own session
 * mechanism is unused - portal identity stays in portal_sessions.
 */

const CLIENT_NAME = "canvas-portal";
const CLEANUP_INTERVAL_MS = 30 * 60 * 1000;

let runtimePromise: Promise<LtiRuntime> | undefined;

export function getLtiRuntime(): Promise<LtiRuntime> {
  // A failed boot (e.g. a transient database outage) must not poison the cache.
  runtimePromise ??= initializeRuntime().catch((error) => {
    runtimePromise = undefined;
    throw error;
  });
  return runtimePromise;
}

/**
 * Import the tool's PKCS#8 private key and derive its public half. The public
 * key is derived from the PEM with node:crypto because jose v6 imports
 * private keys as non-extractable CryptoKeys, so exporting the private JWK to
 * strip its private components would throw.
 */
export async function importLtiKeyPair(pem: string): Promise<CryptoKeyPair> {
  const privateKey = await importPKCS8(pem, "RS256");
  // createPublicKey derives the public half when handed a private PKCS#8 PEM.
  const publicPem = createPublicKey(pem).export({ type: "spki", format: "pem" }) as string;
  const publicKey = await importSPKI(publicPem, "RS256");
  return { privateKey, publicKey };
}

async function initializeRuntime(): Promise<LtiRuntime> {
  const config = loadLtiPortalConfig();
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required");
  const postgres = new PostgresStorage({
    connectionUrl: databaseUrl,
    poolOptions: { max: 2 },
  });
  // Resolve launch configs by pinned client so verification does not require a
  // pre-registered deployment (see client-scoped-storage.ts).
  const storage = withClientScopedLaunchConfig(postgres);
  const keyPair = await importLtiKeyPair(config.privateKeyPem);
  const tool = new LTITool({ stateSecret: config.stateSecret, keyPair, storage });
  const internalClientId = await registerClient(storage, config);
  scheduleCleanup(postgres);
  return { tool, storage, internalClientId, config };
}

function clientEndpoints(config: LtiPortalConfig) {
  return {
    authUrl: config.authUrl,
    tokenUrl: config.tokenUrl,
    jwksUrl: config.jwksUrl,
  };
}

function matchesPinnedPlatform(
  client: Pick<LTIClient, "iss" | "clientId">,
  config: LtiPortalConfig,
) {
  return client.iss === config.iss && client.clientId === config.clientId;
}

/**
 * Register the pinned Canvas platform on boot. Idempotent across restarts and
 * concurrent instances: plain inserts race on the (iss, client_id) unique
 * index, so a violation means another writer already inserted the row.
 * Endpoint overrides changing between restarts converge via updateClient,
 * which also refreshes the adapter's cached launch configs.
 */
async function registerClient(storage: LTIStorage, config: LtiPortalConfig): Promise<string> {
  const existing = (await storage.listClients()).find((client) =>
    matchesPinnedPlatform(client, config),
  );
  if (existing) {
    const endpoints = clientEndpoints(config);
    if (
      existing.authUrl !== endpoints.authUrl ||
      existing.tokenUrl !== endpoints.tokenUrl ||
      existing.jwksUrl !== endpoints.jwksUrl
    ) {
      await storage.updateClient(existing.id, {
        name: existing.name,
        iss: config.iss,
        clientId: config.clientId,
        ...endpoints,
      });
    }
    return existing.id;
  }
  try {
    return await storage.addClient({
      name: CLIENT_NAME,
      iss: config.iss,
      clientId: config.clientId,
      ...clientEndpoints(config),
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const raced = (await storage.listClients()).find((client) =>
      matchesPinnedPlatform(client, config),
    );
    if (!raced) throw error;
    return raced.id;
  }
}

/** Periodically drop expired nonces, the adapter's unused session rows, and stale portal auth rows. */
function scheduleCleanup(storage: PostgresStorage): void {
  const timer = setInterval(() => {
    void storage.cleanup().catch(() => undefined);
    void purgeExpiredPortalAuth().catch(() => undefined);
  }, CLEANUP_INTERVAL_MS);
  timer.unref?.();
}
