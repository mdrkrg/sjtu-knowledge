import type { PortalDatabase } from "./client";
import { portalAuditEvents } from "./schema";

export interface PortalAuditEvent {
  actorCanvasUserId: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  metadata?: Record<string, unknown>;
}

/** Insert one portal audit event; the single write path for the audit table. */
export async function insertPortalAudit(
  db: PortalDatabase,
  event: PortalAuditEvent,
): Promise<void> {
  await db.insert(portalAuditEvents).values({
    id: crypto.randomUUID(),
    actorCanvasUserId: event.actorCanvasUserId,
    actorEmail: event.actorEmail,
    action: event.action,
    targetType: event.targetType,
    targetId: event.targetId,
    metadata: event.metadata ?? {},
  });
}
