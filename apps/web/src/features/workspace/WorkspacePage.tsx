import { Dialog } from "@ark-ui/solid";
import type { RouteSectionProps } from "@solidjs/router";
import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js";
import { createStore } from "solid-js/store";
import { Portal } from "solid-js/web";
import { Button } from "@/components/ui";
import type { AccountActions } from "@/features/auth/AuthGate";
import { GuideHost } from "@/features/guide/GuideHost";
import { Library, PanelRight } from "@/lib/lucide";
import { CanvasSyncMenu, type CanvasSyncState } from "./components/CanvasSyncMenu";

import { ConversationPanel } from "./components/ConversationPanel";
import { LibraryPanel } from "./components/LibraryPanel";
import { ManagementDialogs } from "./components/ManagementDialogs";
import { RightPanel } from "./components/RightPanel";
import {
  CreateWorkspacePanel,
  WorkspaceManagementPanel,
} from "./components/WorkspaceManagementPanel";
import { WorkspaceShell } from "./components/WorkspaceShell";
import { WorkspaceSwitcher } from "./components/WorkspaceSwitcher";
import { createWorkspaceController } from "./createWorkspaceController";
import type { FileAsset } from "./model";
import "katex/dist/katex.min.css";
import "./workspace.css";

const emptyAccountActions: AccountActions = {
  logout: async () => undefined,
  signingOut: () => false,
  error: () => null,
  notice: () => null,
  dismissNotice: () => undefined,
};

export function WorkspacePage(
  props: { accountActions?: AccountActions } & Partial<RouteSectionProps>,
) {
  const controller = createWorkspaceController();
  const [isDesktop, setIsDesktop] = createSignal(false);
  const [hydrated, setHydrated] = createSignal(false);
  const [libraryOpen, setLibraryOpen] = createSignal(false);
  const [evidenceOpen, setEvidenceOpen] = createSignal(false);
  const [workspaceManagementOpen, setWorkspaceManagementOpen] = createSignal(false);
  const [documentRevision, setDocumentRevision] = createSignal(0);
  const [evidenceNavigationRevision, setEvidenceNavigationRevision] = createSignal(0);
  const [fileSearch, setFileSearch] = createSignal("");
  const [sessionAction, setSessionAction] = createSignal<{
    action: "rename" | "delete";
    id: string;
  } | null>(null);
  const [knowledgeBaseAction, setKnowledgeBaseAction] = createSignal<{
    action: "create" | "edit" | "delete";
    workspaceId: string;
    id?: string;
  } | null>(null);
  const [fileAction, setFileAction] = createSignal<FileAsset | null>(null);
  const [canvasSyncByWorkspace, setCanvasSyncByWorkspace] = createStore<
    Record<string, CanvasSyncState>
  >({});

  createEffect(() => {
    const action = knowledgeBaseAction();
    if (action && action.workspaceId !== controller.state.activeWorkspaceId)
      setKnowledgeBaseAction(null);
  });
  const claimElements = new Map<string, HTMLButtonElement>();
  const evidenceElements = new Map<string, HTMLElement>();
  const messageElements = new Map<string, HTMLElement>();
  let mediaQuery: MediaQueryList | undefined;
  const behavior = () => {
    const query = "(prefers-reduced-motion: reduce)";
    const preference = window.matchMedia?.(query);
    return preference?.media === query && preference.matches ? "auto" : "smooth";
  };
  onMount(() => {
    if (window.matchMedia) {
      mediaQuery = window.matchMedia("(min-width: 1280px)");
      const update = () => setIsDesktop(mediaQuery?.matches ?? false);
      mediaQuery.addEventListener("change", update);
      update();
      onCleanup(() => mediaQuery?.removeEventListener("change", update));
    }
    setHydrated(true);
  });
  onMount(() => void controller.initializeSessions());
  onCleanup(() => controller.dispose());
  createEffect(() => {
    documentRevision();
    evidenceNavigationRevision();
    const active = controller.state.activeReference;
    if (!active) return;
    controller.setRightPaneView("evidence");
    const workspace = controller.activeWorkspace();
    const documentIds = new Set(
      active.citation.spans
        .map((span) => span.documentId)
        .concat(active.citation.legacyLocation ? [active.citation.legacyLocation.documentId] : []),
    );
    const files = workspace?.files.filter(
      (file) =>
        documentIds.has(file.id) ||
        (file.backendDocumentId !== undefined && documentIds.has(file.backendDocumentId)),
    );
    const unloaded = files?.filter((file) => !file.document) ?? [];
    if (unloaded.length > 0) {
      void Promise.all(unloaded.map((file) => controller.loadDocument(file.id))).then(() =>
        setDocumentRevision((value) => value + 1),
      );
      return;
    }
    queueMicrotask(() =>
      evidenceElements
        .get(`${active.messageId}:${active.citation.key}`)
        ?.scrollIntoView({ block: "center", behavior: behavior() }),
    );
  });
  const library = () => (
    <LibraryPanel
      controller={controller}
      fileSearch={fileSearch()}
      setFileSearch={setFileSearch}
      onSessionManage={(action, id) => setSessionAction({ action, id })}
      onKnowledgeBaseManage={(action, id) => {
        const workspaceId = controller.state.activeWorkspaceId;
        if (workspaceId) setKnowledgeBaseAction({ action, workspaceId, id });
      }}
      onFileDelete={setFileAction}
    />
  );
  const rightPanel = () => (
    <RightPanel
      controller={controller}
      evidenceRef={(key, element) => {
        if (!element) {
          evidenceElements.delete(key);
          return;
        }
        evidenceElements.set(key, element);
        const active = controller.state.activeReference;
        if (active && key === `${active.messageId}:${active.citation.key}`)
          queueMicrotask(() =>
            element.isConnected
              ? element.scrollIntoView({ block: "center", behavior: behavior() })
              : undefined,
          );
      }}
      onSection={(messageId, citation) => {
        if (controller.activateReference(messageId, citation))
          messageElements
            .get(messageId)
            ?.scrollIntoView({ block: "nearest", behavior: behavior() });
      }}
      onSourceOpened={(messageId) => {
        setEvidenceOpen(false);
        queueMicrotask(() =>
          messageElements.get(messageId)?.scrollIntoView({ block: "center", behavior: behavior() }),
        );
      }}
    />
  );
  const conversation = (
    <ConversationPanel
      controller={controller}
      composerRef={() => undefined}
      claimRef={(id, element) => {
        if (element) claimElements.set(id, element);
        else claimElements.delete(id);
      }}
      messageRef={(id, element) => {
        if (element) messageElements.set(id, element);
        else messageElements.delete(id);
      }}
      onClaim={(messageId, citation) => {
        if (!controller.activateReference(messageId, citation)) return;
        setEvidenceNavigationRevision((value) => value + 1);
        if (!isDesktop()) setEvidenceOpen(true);
      }}
      onCardCreated={() => {
        controller.setRightPaneView("board");
        if (!isDesktop()) setEvidenceOpen(true);
      }}
    />
  );
  const header = (
    <header class="workspace-mobile-header">
      <nav class="workspace-mobile-nav" aria-label="知识空间面板">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setLibraryOpen(true);
          }}
        >
          <Library size={16} />
          资料与会话
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setEvidenceOpen(true);
          }}
        >
          <PanelRight size={16} />
          原文与卡片
        </Button>
      </nav>
    </header>
  );
  const drawer = (
    side: "left" | "right",
    open: boolean,
    setOpen: (open: boolean) => void,
    title: string,
    content: unknown,
  ) => (
    <Dialog.Root open={open} onOpenChange={(details) => setOpen(details.open)}>
      <Portal>
        <Dialog.Backdrop class="workspace-drawer-backdrop" />
        <Dialog.Positioner class={`workspace-drawer-positioner workspace-drawer-${side}`}>
          <Dialog.Content class="workspace-drawer-content">
            <div class="flex justify-between border-b border-slate-200 p-3">
              <Dialog.Title class="font-semibold">{title}</Dialog.Title>
              <Dialog.CloseTrigger class="workspace-close" aria-label={`关闭${title}`}>
                ×
              </Dialog.CloseTrigger>
            </div>
            {content as never}
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
  return (
    <>
      <WorkspaceShell
        helpAction={<GuideHost />}
        header={header}
        library={library()}
        conversation={conversation}
        user={controller.state.user}
        authMethod={controller.state.authMethod}
        accountActions={props.accountActions ?? emptyAccountActions}
        canvasActions={
          <Show
            when={
              controller.state.authMethod !== "lti" &&
              controller.canWriteWorkspace() &&
              controller.state.activeWorkspaceId
            }
          >
            {(workspaceId) => (
              <CanvasSyncMenu
                workspaceId={workspaceId()}
                state={canvasSyncByWorkspace[workspaceId()]}
                onStateChange={(id, state) => setCanvasSyncByWorkspace(id, state)}
              />
            )}
          </Show>
        }
        rightPanel={rightPanel()}
        workspaceSwitcher={
          <WorkspaceSwitcher
            controller={controller}
            onWorkspaceSelected={() => setFileSearch("")}
            onManage={() => setWorkspaceManagementOpen(true)}
          />
        }
      />
      <Show when={hydrated() && !isDesktop()}>
        {drawer("left", libraryOpen(), setLibraryOpen, "资料与会话", library())}
        {drawer("right", evidenceOpen(), setEvidenceOpen, "原文与卡片", rightPanel())}
      </Show>
      <Dialog.Root
        open={workspaceManagementOpen()}
        lazyMount
        unmountOnExit
        onOpenChange={(details) => setWorkspaceManagementOpen(details.open)}
      >
        <Portal>
          <Dialog.Backdrop class="workspace-drawer-backdrop" />
          <Dialog.Positioner class="workspace-management-dialog-positioner">
            <Dialog.Content class="workspace-management-dialog">
              <header class="workspace-management-dialog-header">
                <div>
                  <Dialog.Title>知识空间管理</Dialog.Title>
                  <Dialog.Description>管理当前知识空间的设置、成员与邀请</Dialog.Description>
                </div>
                <Dialog.CloseTrigger class="workspace-close" aria-label="关闭知识空间管理">
                  ×
                </Dialog.CloseTrigger>
              </header>
              <div class="workspace-management-dialog-body">
                <Show when={controller.state.canCreateWorkspace}>
                  <CreateWorkspacePanel controller={controller} />
                </Show>
                <WorkspaceManagementPanel controller={controller} view="manage" />
                <WorkspaceManagementPanel controller={controller} view="invitations" />
              </div>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>
      <ManagementDialogs
        controller={controller}
        sessionAction={sessionAction()}
        knowledgeBaseAction={knowledgeBaseAction()}
        fileAction={fileAction()}
        close={() => {
          setSessionAction(null);
          setKnowledgeBaseAction(null);
          setFileAction(null);
        }}
      />
    </>
  );
}
