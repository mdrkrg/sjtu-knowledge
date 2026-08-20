import { createHash, randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDatabase } from "@/server/db/client";
import { portalSessions } from "@/server/db/schema";

const COOKIE_NAME = "provisioning_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface PortalIdentity {
  id: string;
  email: string;
  displayName: string;
}

export interface NewPortalIdentity {
  email: string;
  displayName: string;
}

export interface CreatedPortalSession {
  token: string;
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
  await getDatabase()
    .insert(portalSessions)
    .values({
      id: randomUUID(),
      tokenHash: tokenHash(token),
      email: normalizeEmail(identity.email),
      displayName: identity.displayName,
      expiresAt,
      createdAt: now,
    });
  return { token, expiresAt };
}

export function portalSessionCookie(token: string): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax${secure}`;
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
      email: portalSessions.email,
      displayName: portalSessions.displayName,
      expiresAt: portalSessions.expiresAt,
    })
    .from(portalSessions)
    .where(eq(portalSessions.tokenHash, tokenHash(token)))
    .limit(1);
  const session = rows[0];
  if (!session || session.expiresAt <= now) return null;
  return { id: session.id, email: session.email, displayName: session.displayName };
}
