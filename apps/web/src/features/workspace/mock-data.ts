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
        files: [
          {
            id: "file-zookeeper",
            name: "ZooKeeper: Wait-free coordination for Internet-scale systems.md",
            kind: "Markdown",
            sizeBytes: 69_500,
            category: "Paper",
            path: "/SE2303/Week04",
            tags: ["ZooKeeper", "coordination"],
            status: "ready",
            statusDetail: "Mock corpus · 已建立索引",
            backendDocumentId: "zookeeper",
            document: { sections: [] },
          },
        ],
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
