import type { WorkspaceRecord } from "@/shared/contracts";
import type { ChatResponse, SessionDetail, SessionSummary } from "./api";
import type { ChatMessage, FileAsset, Session, Workspace, WorkspaceState } from "./model";

export const emptyWorkspace = (record: WorkspaceRecord): Workspace => ({
  ...record,
  files: [],
  knowledgeBases: [],
  fileStatus: "loading",
  fileError: null,
  sessions: [],
  nextSessionCursor: null,
  activeSessionId: null,
  sessionStatus: "loading",
  sessionError: null,
  cards: [],
  cardStatus: "idle",
  cardError: null,
  uploads: [],
  knowledgeBaseMutationStatus: "idle",
  knowledgeBaseMutationId: null,
  knowledgeBaseError: null,
});

export const initialWorkspaceState = (): WorkspaceState => ({
  user: null,
  tenantRequired: false,
  canCreateWorkspace: false,
  workspaceStatus: "loading",
  workspaceError: null,
  workspaces: [],
  activeWorkspaceId: "",
  sidebarView: "files",
  rightPaneView: "evidence",
  previewFileId: null,
  activeReference: null,
});

export const mapSessionMessage = (
  files: readonly FileAsset[],
  message: SessionDetail["messages"]["items"][number] | ChatResponse,
): ChatMessage => ({
  id: message.id,
  role: message.role,
  deliveryState: "complete",
  content: message.parts.map((part) =>
    part.type === "text"
      ? { type: "text", text: part.text }
      : {
          type: "claim",
          text: part.text,
          referenceIds: part.reference_ids,
          citations: [],
        },
  ),
  references: message.references
    .map((reference) => {
      const fileId = files.find((file) => file.backendDocumentId === reference.document_id)?.id;
      return fileId
        ? {
            id: reference.id,
            fileId,
            sectionId: reference.section_id,
            evidence: reference.evidence,
          }
        : undefined;
    })
    .filter((reference): reference is NonNullable<typeof reference> => Boolean(reference)),
});

export const mapSessionSummary = (summary: SessionSummary): Session => ({
  id: summary.id,
  workspaceId: summary.workspace_id,
  title: summary.title,
  workflowId: summary.workflow_id,
  messageCount: summary.message_count,
  messages: [],
  messagesLoaded: false,
  activeTurn: summary.active_turn,
  draft: "",
  responseStatus: summary.active_turn ? "responding" : "idle",
  responseError: null,
});

export const mapSessionDetail = (detail: SessionDetail, files: readonly FileAsset[]): Session => ({
  ...mapSessionSummary(detail),
  messages: detail.messages.items.map((message) => mapSessionMessage(files, message)),
  messagesLoaded: true,
});
