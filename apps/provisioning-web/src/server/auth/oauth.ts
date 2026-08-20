import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { getDatabase } from "@/server/db/client";
import { portalOauthTransactions } from "@/server/db/schema";

export interface CanvasAuthorization {
  state: string;
  url: URL;
}

export interface CanvasAuthorizationIdentity {
  id: string;
  email: string;
}

const TRANSACTION_TTL_MS = 10 * 60 * 1000;

function stateHash(state: string): string {
  return createHash("sha256").update(state).digest("hex");
}

function canvasBaseUrl(): URL {
  const raw = process.env.CANVAS_BASE_URL;
  if (!raw) throw new Error("CANVAS_BASE_URL is required");
  const url = new URL(raw);
  if (
    url.protocol !== "https:" &&
    !(process.env.NODE_ENV !== "production" && url.protocol === "http:")
  )
    throw new Error("CANVAS_BASE_URL must use HTTP or HTTPS");
  return url;
}

export async function createCanvasAuthorization(
  identity: CanvasAuthorizationIdentity,
  now = new Date(),
): Promise<CanvasAuthorization> {
  const clientId = process.env.CANVAS_CLIENT_ID;
  if (!clientId) throw new Error("CANVAS_CLIENT_ID is required");
  const state = randomBytes(32).toString("base64url");
  const redirectUri = process.env.CANVAS_OAUTH_REDIRECT_URI;
  if (!redirectUri) throw new Error("CANVAS_OAUTH_REDIRECT_URI is required");
  const url = new URL("login/oauth2/auth", `${canvasBaseUrl().href.replace(/\/$/, "")}/`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  await getDatabase()
    .insert(portalOauthTransactions)
    .values({
      id: randomUUID(),
      stateHash: stateHash(state),
      sessionId: identity.id,
      email: identity.email.trim().toLowerCase(),
      expiresAt: new Date(now.getTime() + TRANSACTION_TTL_MS),
      createdAt: now,
    });
  return { state, url };
}

export async function consumeCanvasAuthorization(
  state: string,
  now = new Date(),
): Promise<{ id: string; sessionId: string; email: string } | null> {
  const rows = await getDatabase()
    .update(portalOauthTransactions)
    .set({ consumedAt: now })
    .where(
      and(
        eq(portalOauthTransactions.stateHash, stateHash(state)),
        isNull(portalOauthTransactions.consumedAt),
        gt(portalOauthTransactions.expiresAt, now),
      ),
    )
    .returning({
      id: portalOauthTransactions.id,
      sessionId: portalOauthTransactions.sessionId,
      email: portalOauthTransactions.email,
    });
  return rows[0] ?? null;
}
