import type { SessionDetail } from "@/shared/contracts";
import { parseWorkspaceId } from "../validation";
import { getWorkspaceService } from "../weknora/client";
import { SessionService } from "./service";

export async function authorizeSession(sessionId: string): Promise<SessionDetail> {
  const detail = new SessionService().get(sessionId);
  await getWorkspaceService(parseWorkspaceId(detail.workspace_id));
  return detail;
}
