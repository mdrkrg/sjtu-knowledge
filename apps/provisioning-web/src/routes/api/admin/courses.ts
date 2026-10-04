import { z } from "zod";
import { requireAdmin } from "@/server/auth/admin";
import { PortalAdminRepository } from "@/server/db/portal-repositories";

const querySchema = z.object({
  status: z.string().optional(),
  courseId: z.coerce.number().int().positive().optional(),
  activeSyncTeacherEmail: z.string().optional(),
  term: z.string().optional(),
  page: z.coerce.number().int().positive().default(1),
});

export async function GET({ request }: { request: Request }): Promise<Response> {
  try {
    await requireAdmin(request);
  } catch (error) {
    if (error instanceof Response) return error;
    throw error;
  }
  const url = new URL(request.url);
  const parsed = querySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) return Response.json({ error: "INVALID_FILTER" }, { status: 400 });
  const { page, ...filter } = parsed.data;
  return Response.json(await new PortalAdminRepository().listCourses(filter, page));
}
