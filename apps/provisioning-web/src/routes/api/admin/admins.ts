import { z } from "zod";
import { requireAdmin } from "@/server/auth/admin";
import { PortalAdminRepository } from "@/server/db/portal-repositories";

const emailSchema = z.object({ email: z.string().email() });

export async function GET({ request }: { request: Request }): Promise<Response> {
  await requireAdmin(request);
  return Response.json({ admins: await new PortalAdminRepository().listAdmins() });
}

export async function POST({ request }: { request: Request }): Promise<Response> {
  const actor = await requireAdmin(request);
  const input = emailSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: "INVALID_EMAIL" }, { status: 400 });
  await new PortalAdminRepository().upsertAdmin(input.data.email, actor.email);
  return Response.json({ added: true }, { status: 201 });
}

export async function DELETE({ request }: { request: Request }): Promise<Response> {
  const actor = await requireAdmin(request);
  const input = emailSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: "INVALID_EMAIL" }, { status: 400 });
  const removed = await new PortalAdminRepository().removeAdmin(
    input.data.email.toLowerCase(),
    actor.email,
  );
  return removed
    ? Response.json({ removed: true })
    : Response.json({ error: "LAST_ADMIN_OR_MISSING" }, { status: 409 });
}
