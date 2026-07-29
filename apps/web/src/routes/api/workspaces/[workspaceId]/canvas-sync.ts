import type { DataSource } from "@sjtu-knowledge/weknora-sdk";
import { requireCsrf } from "@/server/auth/csrf";
import { getPrincipalWorkspaceService, requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { errorResponse, parseWorkspaceId } from "@/server/validation";
import type { CanvasSyncSummary } from "@/shared/contracts";

const CONCURRENCY = 4;

async function mapConcurrent<T>(
  items: readonly T[],
  visit: (item: T) => Promise<void>,
): Promise<void> {
  let nextIndex = 0;
  const worker = async (): Promise<void> => {
    while (nextIndex < items.length) {
      const item = items[nextIndex];
      nextIndex += 1;
      if (item !== undefined) await visit(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, () => worker()));
}

export async function POST({
  params,
  request,
}: {
  params: { workspaceId: string };
  request: Request;
}): Promise<Response> {
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const workspaceId = parseWorkspaceId(params.workspaceId);
    const service = await getPrincipalWorkspaceService(principal, workspaceId);
    await service.requireWriteAccess();

    const summary: CanvasSyncSummary = {
      started: 0,
      alreadyRunning: 0,
      inactive: 0,
      triggerFailed: 0,
      scanFailed: 0,
    };
    const sources = new Map<string, DataSource>();
    const knowledgeBases = await service.listKnowledgeBases();

    await mapConcurrent(knowledgeBases, async (knowledgeBase) => {
      try {
        const listed = await service.client.dataSources.list(knowledgeBase.id);
        const trusted = listed.every(
          (source) =>
            source.tenant_id === workspaceId && source.knowledge_base_id === knowledgeBase.id,
        );
        if (!trusted) {
          summary.scanFailed += 1;
          return;
        }
        for (const source of listed) {
          if (!sources.has(source.id)) sources.set(source.id, source);
        }
      } catch {
        summary.scanFailed += 1;
      }
    });

    const eligible: DataSource[] = [];
    for (const source of sources.values()) {
      if (source.type !== "canvas") continue;
      if (source.status !== "active") {
        summary.inactive += 1;
      } else if (source.latest_sync_log?.status === "running") {
        summary.alreadyRunning += 1;
      } else {
        eligible.push(source);
      }
    }

    await mapConcurrent(eligible, async (source) => {
      try {
        await service.client.dataSources.triggerSync(source.id);
        summary.started += 1;
      } catch {
        summary.triggerFailed += 1;
      }
    });

    return Response.json({ success: true, data: summary });
  } catch (error) {
    return authErrorResponse(error) ?? errorResponse(error);
  }
}
