import { errorFields, logger } from "../logging";
import { CardService } from "./service";

export function deleteUserCardsBestEffort(
  workspaceId: number,
  userId: string,
  operation: "leave_workspace" | "remove_member",
): void {
  try {
    new CardService().deleteForUser(workspaceId, userId);
  } catch (error) {
    logger.error("card.membership_cleanup_failed", {
      workspace_id: String(workspaceId),
      operation,
      user_id: userId,
      ...errorFields(error, "CARD_MEMBERSHIP_CLEANUP_FAILED"),
    });
  }
}
