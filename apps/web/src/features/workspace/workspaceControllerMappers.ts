import type { SourceReference, WorkspaceCard, WorkspaceRecord } from "@/shared/contracts";
import type { ChatResponse, SessionDetail, SessionSummary } from "./api";
import type {
  ChatMessage,
  FileAsset,
  Session,
  Workspace,
  WorkspaceCard as WorkspaceCardModel,
  WorkspaceState,
} from "./model";

export const mapWorkspaceCard = (card: WorkspaceCard): WorkspaceCardModel => ({
  id: card.id,
  workspaceId: card.workspace_id,
  content: card.content,
  position: card.position,
  sourceSessionId: card.source_session_id,
  sourceMessageId: card.source_message_id,
  sourceStatus: card.source_session_id && card.source_message_id ? "idle" : "unavailable",
});

export const emptyWorkspace = (record: WorkspaceRecord): Workspace => ({
  ...record,
  files: [],
  knowledgeBases: [],
  fileStatus: "loading",
  fileError: null,
  sessions: [],
  nextSessionCursor: null,
  activeSessionId: null,
  temporarySessionActive: false,
  temporaryDraft: "",
  deletingSessionIds: [],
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
  authMethod: null,
  workspaceStatus: "loading",
  workspaceError: null,
  workspaces: [],
  activeWorkspaceId: "",
  sidebarView: "files",
  rightPaneView: "evidence",
  previewFileId: null,
  activeReference: null,
});

const normalizeReference = (
  reference: SourceReference,
): NonNullable<ChatMessage["references"]>[number] =>
  "version" in reference
    ? {
        id: reference.id,
        version: 2,
        snapshot: reference.snapshot,
        kind: reference.kind,
        spans: reference.spans,
      }
    : {
        id: reference.id,
        version: "legacy",
        snapshot: { text: reference.evidence.text, raw: reference.evidence.text },
        kind: "legacy",
        spans: [],
        legacyLocation: {
          documentId: reference.document_id,
          sectionId: reference.section_id,
          rendered: reference.evidence,
        },
      };

export const mapSessionMessage = (
  _files: readonly FileAsset[],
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
  references: message.references.map(normalizeReference),
  citationStatus: message.citation_status ?? "legacy",
  ...(message.citation_diagnostics ? { citationDiagnostics: message.citation_diagnostics } : {}),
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
