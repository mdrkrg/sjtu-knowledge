import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { getDatabase } from "@/server/db/client";
import { portalOauthTransactions, portalSessions } from "@/server/db/schema";

const COOKIE_NAME = "provisioning_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface PortalIdentity {
  id: string;
  canvasUserId: string;
  email: string;
  displayName: string;
}

export interface NewPortalIdentity {
  email: string;
  canvasUserId: string;
  displayName: string;
  /** Canvas SIS user id (jAccount) captured from the LTI custom claim, when present. */
  sisUserId?: string | null;
  /** LTI sub claim (platform-scoped UUID), kept for audit. */
  ltiSub?: string | null;
}

export interface CreatedPortalSession {
  token: string;
  id: string;
  expiresAt: Date;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function readCookie(request: Request): string | null {
  const cookies = request.headers.get("cookie")?.split(";") ?? [];
  const value = cookies.find((entry) => entry.trim().startsWith(`${COOKIE_NAME}=`));
  return value ? decodeURIComponent(value.trim().slice(COOKIE_NAME.length + 1)) : null;
}

export async function createPortalSession(
  identity: NewPortalIdentity,
  now = new Date(),
): Promise<CreatedPortalSession> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  const id = randomUUID();
  await getDatabase()
    .insert(portalSessions)
    .values({
      id,
      tokenHash: tokenHash(token),
      canvasUserId: identity.canvasUserId,
      email: normalizeEmail(identity.email),
      displayName: identity.displayName,
      sisUserId: identity.sisUserId ?? null,
      ltiSub: identity.ltiSub ?? null,
      expiresAt,
      createdAt: now,
    });
  return { id, token, expiresAt };
}

export function portalSessionCookie(token: string): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax${secure}`;
}

export function clearPortalSessionCookie(): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`;
}
export async function resolvePortalSession(
  request: Request,
  now = new Date(),
): Promise<PortalIdentity | null> {
  const token = readCookie(request);
  if (!token) return null;
  const rows = await getDatabase()
    .select({
      id: portalSessions.id,
      canvasUserId: portalSessions.canvasUserId,
      email: portalSessions.email,
      displayName: portalSessions.displayName,
      expiresAt: portalSessions.expiresAt,
    })
    .from(portalSessions)
    .where(eq(portalSessions.tokenHash, tokenHash(token)))
    .limit(1);
  const session = rows[0];
  if (!session || session.expiresAt <= now) return null;
  return {
    id: session.id,
    canvasUserId: session.canvasUserId,
    email: session.email,
    displayName: session.displayName,
  };
}

export async function deletePortalSession(request: Request): Promise<void> {
  const token = readCookie(request);
  if (!token) return;
  await getDatabase().transaction(async (tx) => {
    const sessions = await tx
      .delete(portalSessions)
      .where(eq(portalSessions.tokenHash, tokenHash(token)))
      .returning({ id: portalSessions.id });
    const session = sessions[0];
    if (!session) return;
    await tx
      .update(portalOauthTransactions)
      .set({ encryptedAccessToken: null, encryptedRefreshToken: null, completedAt: new Date() })
      .where(
        and(
          eq(portalOauthTransactions.sessionId, session.id),
          isNull(portalOauthTransactions.completedAt),
        ),
      );
  });
}
