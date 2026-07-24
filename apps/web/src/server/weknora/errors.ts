export class WorkspaceAuthorizationError extends Error {
  readonly code = "WORKSPACE_FORBIDDEN";
  readonly status = 403;

  constructor() {
    super("Workspace write access required");
    this.name = "WorkspaceAuthorizationError";
  }
}
