import type { SessionDetail } from "@/shared/contracts";
import { parseTenantId } from "../validation";
import { getWorkspaceService } from "../weknora/client";
import { SessionService } from "./service";

export async function authorizeSession(sessionId: string): Promise<SessionDetail> {
  const detail = new SessionService().get(sessionId);
  await getWorkspaceService(parseTenantId(detail.workspace_id));
  return detail;
}
