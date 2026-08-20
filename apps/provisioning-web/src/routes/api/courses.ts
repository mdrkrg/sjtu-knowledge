import { and, desc, eq, inArray } from "drizzle-orm";
import { resolvePortalSession } from "@/server/auth/session";
import { getDatabase } from "@/server/db/client";
import { courseTeachers, grants, rosterSyncLog } from "@/server/db/schema";

export async function GET({ request }: { request: Request }): Promise<Response> {
  const identity = await resolvePortalSession(request);
  if (!identity) throw new Response("Authentication required", { status: 401 });
  const db = getDatabase();
  const rows = await db
    .select({ grant: grants, authorization: courseTeachers })
    .from(courseTeachers)
    .innerJoin(grants, eq(grants.courseId, courseTeachers.courseId))
    .where(
      and(
        eq(courseTeachers.teacherEmail, identity.email),
        inArray(courseTeachers.status, ["pending", "active", "revoking"]),
      ),
    )
    .orderBy(grants.courseId);
  const courses = await Promise.all(
    rows.map(async ({ grant, authorization }) => {
      const latest = await db
        .select({ status: rosterSyncLog.status, runAt: rosterSyncLog.runAt })
        .from(rosterSyncLog)
        .where(eq(rosterSyncLog.courseId, grant.courseId))
        .orderBy(desc(rosterSyncLog.runAt))
        .limit(1);
      return {
        ...grant,
        authorizationStatus: authorization.status,
        lastSyncStatus: latest[0]?.status ?? null,
        lastSyncAt: latest[0]?.runAt ?? null,
      };
    }),
  );
  return Response.json({ courses });
}
