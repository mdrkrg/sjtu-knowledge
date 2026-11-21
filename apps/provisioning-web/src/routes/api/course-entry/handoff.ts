import type { APIEvent } from "@solidjs/start/server";
import { eq } from "drizzle-orm";
import { courseHandoff } from "@/server/course-handoff";
import { getDatabase } from "@/server/db/client";
import { grants } from "@/server/db/schema";

export function GET({ request }: APIEvent): Promise<Response> {
  return courseHandoff(request, async (contextId) => {
    const [grant] = await getDatabase()
      .select({ tenantId: grants.tenantId })
      .from(grants)
      .where(eq(grants.ltiContextId, contextId))
      .limit(1);
    return grant?.tenantId ?? null;
  });
}
