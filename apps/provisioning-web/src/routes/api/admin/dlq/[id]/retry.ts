import { requireAdmin } from "@/server/auth/admin";
import { PortalAdminRepository } from "@/server/db/portal-repositories";

export async function POST({
  request,
  params,
}: {
  request: Request;
  params: { id: string };
}): Promise<Response> {
  const admin = await requireAdmin(request);
  const id = Number(params.id);
  if (!Number.isSafeInteger(id) || id <= 0)
    return Response.json({ error: "INVALID_DLQ" }, { status: 400 });
  const input = (await request.json().catch(() => null)) as unknown;
  if (!input || typeof input !== "object" || !("expectedNextRetryAt" in input))
    return Response.json({ error: "EXPECTED_STATE_REQUIRED" }, { status: 400 });
  const expectedNextRetryAt = new Date(String(input.expectedNextRetryAt));
  if (Number.isNaN(expectedNextRetryAt.getTime()))
    return Response.json({ error: "INVALID_EXPECTED_STATE" }, { status: 400 });
  const repository = new PortalAdminRepository();
  const retried = await repository.retryDlq(id, expectedNextRetryAt);
  if (!retried) return Response.json({ error: "DLQ_ALREADY_PROCESSED" }, { status: 409 });
  await repository.audit(admin.email, "dlq.retry", "dlq", String(id));
  return Response.json({ retried: true });
}
