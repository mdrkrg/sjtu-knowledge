import { Dialog } from "@ark-ui/solid";
import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { Button } from "@/components/ui";
import { ConversationPanel } from "./components/ConversationPanel";
import { LibraryPanel } from "./components/LibraryPanel";
import { ManagementDialogs } from "./components/ManagementDialogs";
import { RightPanel } from "./components/RightPanel";
import { WorkspaceAccessDialog } from "./components/WorkspaceAccessDialog";
import { WorkspaceShell } from "./components/WorkspaceShell";
import { createWorkspaceController } from "./createWorkspaceController";
import "./workspace.css";

export function WorkspacePage() {
  const controller = createWorkspaceController();
  const [isDesktop, setIsDesktop] = createSignal(false);
  const [hydrated, setHydrated] = createSignal(false);
  const [libraryOpen, setLibraryOpen] = createSignal(false);
  const [evidenceOpen, setEvidenceOpen] = createSignal(false);
  const [documentRevision, setDocumentRevision] = createSignal(0);
  const [fileSearch, setFileSearch] = createSignal("");
  const [uploadErrors, setUploadErrors] = createSignal<
    { name: string; reason: "unsupported-type" | "duplicate" }[]
  >([]);
  const [workspaceAction, setWorkspaceAction] = createSignal<"create" | "rename" | "delete" | null>(
    null,
  );
  const [accessOpen, setAccessOpen] = createSignal(false);
  const [sessionAction, setSessionAction] = createSignal<{
    action: "rename" | "delete";
    id: string;
  } | null>(null);
  const claimElements = new Map<string, HTMLButtonElement>();
  const evidenceElements = new Map<string, HTMLElement>();
  const messageElements = new Map<string, HTMLElement>();
  let mediaQuery: MediaQueryList | undefined;
  const behavior = () =>
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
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
    const active = controller.state.activeReference;
    if (!active) return;
    const session = controller.activeSession();
    const reference = session?.messages
      .find((message) => message.id === active.messageId)
      ?.references?.find((item) => item.id === active.referenceId);
    if (!reference) return;
    controller.setRightPaneView("evidence");
    const file = controller.activeWorkspace()?.files.find((item) => item.id === reference.fileId);
    if (!file) return;
    if (!file.document?.sections.length) {
      void controller.loadDocument(file.id).then(() => setDocumentRevision((value) => value + 1));
      return;
    }
    queueMicrotask(() =>
      evidenceElements
        .get(`${active.messageId}:${active.referenceId}`)
        ?.scrollIntoView({ block: "center", behavior: behavior() }),
    );
  });
  const library = () => (
    <LibraryPanel
      controller={controller}
      fileSearch={fileSearch()}
      uploadErrors={uploadErrors()}
      setFileSearch={setFileSearch}
      setUploadErrors={setUploadErrors}
      onManage={(action) => {
        if (action === "access") {
          setAccessOpen(true);
          void controller.loadWorkspaceMembers();
        } else setWorkspaceAction(action);
      }}
      onSessionManage={(action, id) => setSessionAction({ action, id })}
    />
  );
  const rightPanel = () => (
    <RightPanel
      controller={controller}
      evidenceRef={(key, element) => {
        if (element) evidenceElements.set(key, element);
        else evidenceElements.delete(key);
      }}
      onSection={(messageId, referenceId) => {
        if (controller.activateReference(messageId, referenceId))
          messageElements
            .get(messageId)
            ?.scrollIntoView({ block: "nearest", behavior: behavior() });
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
      onClaim={(messageId, referenceId) => {
        if (controller.activateReference(messageId, referenceId)) {
          controller.setRightPaneView("evidence");
          if (!isDesktop()) setEvidenceOpen(true);
        }
      }}
      onCardCreated={() => {
        if (!isDesktop()) setEvidenceOpen(true);
      }}
    />
  );
  const header = (
    <header class="workspace-mobile-header border-b border-slate-200 p-3">
      <div class="flex justify-between gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setLibraryOpen(true);
          }}
        >
          资料与会话
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setEvidenceOpen(true);
          }}
        >
          原文与看板
        </Button>
      </div>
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
        header={header}
        library={library()}
        conversation={conversation}
        rightPanel={rightPanel()}
        syncStatus={controller.activeWorkspace()?.syncStatus ?? "idle"}
        syncLabel={controller.activeWorkspace()?.lastSyncedLabel ?? "未同步"}
        onSync={() => controller.syncWorkspace()}
      />
      <Show when={hydrated() && !isDesktop()}>
        {drawer("left", libraryOpen(), setLibraryOpen, "资料与会话", library())}
        {drawer("right", evidenceOpen(), setEvidenceOpen, "原文与看板", rightPanel())}
      </Show>
      <WorkspaceAccessDialog
        controller={controller}
        open={accessOpen()}
        close={() => setAccessOpen(false)}
      />
      <ManagementDialogs
        controller={controller}
        workspaceAction={workspaceAction()}
        sessionAction={sessionAction()}
        close={() => {
          setWorkspaceAction(null);
          setSessionAction(null);
        }}
      />
    </>
  );
}
