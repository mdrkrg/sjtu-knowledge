import { PortalAdminRepository } from "../db/portal-repositories";
import { type PortalIdentity, portalAuthRequiredResponse, resolvePortalSession } from "./session";

export async function requireAdmin(request: Request): Promise<PortalIdentity> {
  const identity = await resolvePortalSession(request);
  if (!identity) throw portalAuthRequiredResponse();
  const repository = new PortalAdminRepository();
  await repository.bootstrapAdmins(process.env.OPS_EMAIL_WHITELIST);
  if (!(await repository.isAdmin(identity.email)))
    throw new Response("Administrator access required", { status: 403 });
  return identity;
}
