import { and, desc, eq, isNotNull } from "drizzle-orm";
import { decryptCredential } from "@/server/auth/credential-vault";
import { resolvePortalSession } from "@/server/auth/session";
import { listCanvasTeacherCourses } from "@/server/canvas/client";
import { getDatabase } from "@/server/db/client";
import { portalOauthTransactions } from "@/server/db/schema";

export async function GET({ request }: { request: Request }): Promise<Response> {
  const session = await resolvePortalSession(request);
  if (!session) return Response.json({ error: "AUTH_REQUIRED" }, { status: 401 });
  const rows = await getDatabase()
    .select({ encryptedAccessToken: portalOauthTransactions.encryptedAccessToken })
    .from(portalOauthTransactions)
    .where(
      and(
        eq(portalOauthTransactions.email, session.email),
        isNotNull(portalOauthTransactions.authorizedAt),
      ),
    )
    .orderBy(desc(portalOauthTransactions.authorizedAt))
    .limit(1);
  const envelope = rows[0]?.encryptedAccessToken;
  if (!envelope) return Response.json({ error: "CANVAS_AUTH_REQUIRED" }, { status: 409 });
  return Response.json({ courses: await listCanvasTeacherCourses(decryptCredential(envelope)) });
}
