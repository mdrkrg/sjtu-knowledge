import type { SessionDetail } from "@/shared/contracts";
import { parseTenantId } from "../validation";
import { ensureLocalWorkspace } from "../workspaces/persistence";
import { SessionService } from "./service";

export async function authorizeSession(sessionId: string): Promise<SessionDetail> {
  const detail = new SessionService().get(sessionId);
  await ensureLocalWorkspace(parseTenantId(detail.workspace_id));
  return detail;
}
