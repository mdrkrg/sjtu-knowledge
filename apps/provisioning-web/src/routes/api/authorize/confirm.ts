import { and, desc, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { decryptCredential } from "@/server/auth/credential-vault";
import { resolvePortalSession } from "@/server/auth/session";
import { listCanvasTeacherCourses } from "@/server/canvas/client";
import { getDatabase } from "@/server/db/client";
import { portalOauthTransactions } from "@/server/db/schema";
import { authorizeCourses } from "@/server/provisioning/authorize";
import { PostgresAuthorizationStore } from "@/server/provisioning/postgres-store";

const inputSchema = z.object({
  courseIds: z.array(z.number().int().positive()).min(1),
  policyVersion: z.string().min(1).max(64),
});

export async function POST({ request }: { request: Request }): Promise<Response> {
  const session = await resolvePortalSession(request);
  if (!session) return Response.json({ error: "AUTH_REQUIRED" }, { status: 401 });
  const input = inputSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: "INVALID_INPUT" }, { status: 400 });
  const rows = await getDatabase()
    .select()
    .from(portalOauthTransactions)
    .where(
      and(
        eq(portalOauthTransactions.email, session.email),
        isNotNull(portalOauthTransactions.authorizedAt),
      ),
    )
    .orderBy(desc(portalOauthTransactions.authorizedAt))
    .limit(1);
  const authorization = rows[0];
  if (
    !authorization?.encryptedAccessToken ||
    !authorization.encryptedRefreshToken ||
    !authorization.authorizedAt
  )
    return Response.json({ error: "CANVAS_AUTH_REQUIRED" }, { status: 409 });
  const accessToken = decryptCredential(authorization.encryptedAccessToken);
  const allowed = await listCanvasTeacherCourses(accessToken);
  const selected = allowed.filter((course) => input.data.courseIds.includes(course.id));
  if (selected.length !== new Set(input.data.courseIds).size)
    return Response.json({ error: "COURSE_NOT_AUTHORIZED" }, { status: 403 });
  await authorizeCourses(new PostgresAuthorizationStore(), {
    teacherEmail: session.email,
    teacherSisUserId: null,
    credential: {
      accessToken,
      refreshToken: decryptCredential(authorization.encryptedRefreshToken),
      expiresAt: null,
    },
    courses: selected,
    policyVersion: input.data.policyVersion,
    authorizedAt: authorization.authorizedAt,
  });
  return Response.json({ accepted: selected.map((course) => course.id) }, { status: 202 });
}
