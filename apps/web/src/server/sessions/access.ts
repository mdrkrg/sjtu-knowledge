import type { SessionDetail } from "@/shared/contracts";
import { getPrincipalWorkspaceService, requirePrincipal } from "../auth/principal";
import { parseWorkspaceId } from "../validation";
import { SessionService } from "./service";

export async function authorizeSession(
  request: Request,
  sessionId: string,
): Promise<SessionDetail> {
  const principal = await requirePrincipal(request);
  const detail = await new SessionService().get(sessionId, principal.userId);
  await getPrincipalWorkspaceService(principal, parseWorkspaceId(detail.workspace_id));
  return detail;
}
