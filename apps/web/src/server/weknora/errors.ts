export class WorkspaceAuthorizationError extends Error {
  readonly code = "WORKSPACE_FORBIDDEN";
  readonly status = 403;

  constructor() {
    super("Workspace write access required");
    this.name = "WorkspaceAuthorizationError";
  }
}

export class ActiveWorkspaceDeleteForbiddenError extends Error {
  readonly code = "ACTIVE_WORKSPACE_DELETE_FORBIDDEN";
  readonly status = 409;

  constructor() {
    super("请先切换到其他 Workspace");
    this.name = "ActiveWorkspaceDeleteForbiddenError";
  }
}
