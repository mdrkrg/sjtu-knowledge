import type { WorkspaceState } from "./model";

export function createMockWorkspaceState(): WorkspaceState {
  return {
    activeWorkspaceId: "workspace-1",
    sidebarView: "files",
    rightPaneView: "evidence",
    activeReference: null,
    selectedFileId: null,
    workspaces: [
      {
        id: "workspace-1",
        name: "SE2303-01 软件工程",
        description: "",
        status: "active",
        organizationId: "org-workspace-1",
        myRole: "owner",
        defaultKnowledgeBaseId: "kb-workspace-1",
        members: [],
        memberStatus: "idle",
        memberError: null,

        fileStatus: "idle",
        fileError: null,
        files: [],
        knowledgeBases: [],
        sessions: [],
        activeSessionId: null,
        sessionStatus: "loading",
        sessionError: null,
        cards: [],
        cardStatus: "idle",
        cardError: null,
        uploads: [],
        syncStatus: "idle",
        lastSyncedLabel: "刚刚同步",
      },
    ],
  };
}
