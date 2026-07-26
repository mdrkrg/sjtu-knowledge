const routePatterns: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\/api\/sessions\/[^/]+\/messages$/, "/api/sessions/:sessionId/messages"],
  [/^\/api\/sessions\/[^/]+\/fork$/, "/api/sessions/:sessionId/fork"],
  [/^\/api\/sessions\/[^/]+$/, "/api/sessions/:sessionId"],
  [/^\/api\/sessions$/, "/api/sessions"],
  [
    /^\/api\/knowledge-bases\/[^/]+\/documents\/[^/]+\/status$/,
    "/api/knowledge-bases/:knowledgeBaseId/documents/:documentId/status",
  ],
  [/^\/api\/knowledge-bases\/[^/]+\/documents$/, "/api/knowledge-bases/:knowledgeBaseId/documents"],
  [/^\/api\/documents\/[^/]+\/images$/, "/api/documents/:documentId/images"],
  [/^\/api\/documents\/[^/]+$/, "/api/documents/:documentId"],
  [/^\/api\/documents$/, "/api/documents"],
  [
    /^\/api\/workspaces\/invitations\/[^/]+\/(accept|decline)$/,
    "/api/workspaces/invitations/:invitationId/:action",
  ],
  [/^\/api\/workspaces\/invitations$/, "/api/workspaces/invitations"],
  [/^\/api\/workspaces\/[^/]+\/members\/[^/]+$/, "/api/workspaces/:workspaceId/members/:userId"],
  [/^\/api\/workspaces\/[^/]+\/members$/, "/api/workspaces/:workspaceId/members"],
  [
    /^\/api\/workspaces\/[^/]+\/invitations\/[^/]+$/,
    "/api/workspaces/:workspaceId/invitations/:invitationId",
  ],
  [/^\/api\/workspaces\/[^/]+\/invitations$/, "/api/workspaces/:workspaceId/invitations"],
  [/^\/api\/workspaces\/[^/]+\/invite-links$/, "/api/workspaces/:workspaceId/invite-links"],
  [/^\/api\/workspaces\/[^/]+\/leave$/, "/api/workspaces/:workspaceId/leave"],
  [/^\/api\/workspaces\/[^/]+$/, "/api/workspaces/:workspaceId"],
  [/^\/api\/workspaces\/[^/]+\/cards\/order$/, "/api/workspaces/:workspaceId/cards/order"],
  [/^\/api\/workspaces\/[^/]+\/cards$/, "/api/workspaces/:workspaceId/cards"],
  [/^\/api\/workspaces\/switch$/, "/api/workspaces/switch"],
  [/^\/api\/workspaces$/, "/api/workspaces"],
];

export function normalizeApiRoute(pathname: string): string {
  return routePatterns.find(([pattern]) => pattern.test(pathname))?.[1] ?? "/api/:unmatched";
}

export function requestLogLevel(status: number): "info" | "warn" | "error" {
  if (status >= 500) return "error";
  if ([403, 409, 413].includes(status)) return "warn";
  return "info";
}
