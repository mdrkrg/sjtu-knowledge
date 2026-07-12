import type { WorkspaceState } from "./model";

export function createMockWorkspaceState(): WorkspaceState {
  return {
    activeWorkspaceId: "workspace-1",
    sidebarView: "files",
    workspaceView: "conversation",
    activeReference: null,
    workspaces: [
      {
        id: "workspace-1",
        name: "SE2303-01 软件工程",
        referencedFileIds: ["file-zookeeper"],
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
        sessions: [
          {
            id: "session-1",
            workspaceId: "workspace-1",
            title: "ZooKeeper 阅读",
            workflowId: "blank",
            draft: "",
            responseStatus: "idle",
            responseError: null,
            messages: [
              {
                id: "message-1",
                role: "user",
                content: [{ type: "text", text: "What is ZooKeeper?" }],
              },
              {
                id: "message-2",
                role: "assistant",
                references: [
                  {
                    id: "zookeeper-reference-1",
                    ordinal: 1,
                    fileId: "file-zookeeper",
                    sectionId: "zookeeper-abstract",
                  },
                  {
                    id: "zookeeper-reference-2",
                    ordinal: 2,
                    fileId: "file-zookeeper",
                    sectionId: "zookeeper-1-introduction",
                  },
                ],
                content: [
                  { type: "text", text: "ZooKeeper is a coordination service. " },
                  {
                    type: "claim",
                    text: "It provides a simple, high-performance kernel for building coordination primitives in distributed applications.",
                    referenceIds: ["zookeeper-reference-1"],
                  },
                  { type: "text", text: " " },
                  {
                    type: "claim",
                    text: "The introduction identifies configuration, group membership, leader election, and locks as common coordination needs.",
                    referenceIds: ["zookeeper-reference-2"],
                  },
                ],
              },
            ],
          },
        ],
        activeSessionId: "session-1",
        boardColumns: [],
        mapNodes: [],
        uploads: [],
        syncStatus: "idle",
        lastSyncedLabel: "刚刚同步",
      },
    ],
  };
}
