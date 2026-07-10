import { Dialog } from "@ark-ui/solid";
import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { Button } from "@/components/ui";
import { createWorkspaceController } from "./createWorkspaceController";
import { ConversationPanel } from "./components/ConversationPanel";
import { EvidencePanel } from "./components/EvidencePanel";
import { LibraryPanel } from "./components/LibraryPanel";
import { ManagementDialogs } from "./components/ManagementDialogs";
import { WorkspaceShell } from "./components/WorkspaceShell";
import "./workspace.css";

export function WorkspacePage() {
  const controller = createWorkspaceController();
  const [isDesktop, setIsDesktop] = createSignal(false);
  const [libraryOpen, setLibraryOpen] = createSignal(false);
  const [evidenceOpen, setEvidenceOpen] = createSignal(false);
  const [fileSearch, setFileSearch] = createSignal("");
  const [sessionSearch, setSessionSearch] = createSignal("");
  const [uploadErrors, setUploadErrors] = createSignal<
    { name: string; reason: "unsupported-type" | "duplicate" }[]
  >([]);
  const [workspaceAction, setWorkspaceAction] = createSignal<"create" | "rename" | "delete" | null>(
    null,
  );
  const [sessionAction, setSessionAction] = createSignal<{
    action: "rename" | "delete";
    id: string;
  } | null>(null);
  const [announcement, setAnnouncement] = createSignal("");
  const citationElements = new Map<string, HTMLButtonElement>();
  const snippetElements = new Map<string, HTMLButtonElement>();
  const messageElements = new Map<string, HTMLElement>();
  const evidenceElements = new Map<string, HTMLElement>();
  let mediaQuery: MediaQueryList | undefined;
  const reducedMotion = () =>
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const behavior = () => (reducedMotion() ? "auto" : "smooth");
  onMount(() => {
    if (!window.matchMedia) return;
    mediaQuery = window.matchMedia("(min-width: 1280px)");
    const update = () => {
      setIsDesktop(mediaQuery?.matches ?? false);
      setLibraryOpen(false);
      setEvidenceOpen(false);
    };
    update();
    mediaQuery.addEventListener("change", update);
    onCleanup(() => mediaQuery?.removeEventListener("change", update));
  });
  onCleanup(() => controller.dispose());
  createEffect(() => {
    const active = controller.state.activeReference;
    if (!active) return;
    const reference = citationElements.get(active.referenceId);
    const snippet = snippetElements.get(active.referenceId);
    const evidence = controller
      .activeWorkspace()
      ?.files.find((file) =>
        controller
          .activeSession()
          ?.messages.some((item) =>
            item.references?.some(
              (reference) => reference.id === active.referenceId && reference.fileId === file.id,
            ),
          ),
      );
    if (evidence)
      evidenceElements.get(evidence.id)?.scrollIntoView({ block: "nearest", behavior: behavior() });
    snippet?.scrollIntoView({ block: "nearest", behavior: behavior() });
    reference?.scrollIntoView({ block: "nearest", behavior: behavior() });
  });
  const library = (
    <LibraryPanel
      controller={controller}
      fileSearch={fileSearch()}
      sessionSearch={sessionSearch()}
      uploadErrors={uploadErrors()}
      setFileSearch={setFileSearch}
      setSessionSearch={setSessionSearch}
      setUploadErrors={setUploadErrors}
      onManage={setWorkspaceAction}
      onSessionManage={(action, id) => setSessionAction({ action, id })}
      onSessionSelected={() => {
        setLibraryOpen(false);
        setAnnouncement("已切换会话");
      }}
    />
  );
  const evidence = (
    <EvidencePanel
      controller={controller}
      evidenceRef={(id, element) => evidenceElements.set(id, element)}
      snippetRef={(id, element) => snippetElements.set(id, element)}
      onSnippet={(messageId, referenceId) => {
        controller.activateReference(messageId, referenceId);
        messageElements.get(messageId)?.scrollIntoView({ block: "nearest", behavior: behavior() });
      }}
    />
  );
  const conversation = (
    <ConversationPanel
      controller={controller}
      composerRef={() => undefined}
      citationRef={(id, element) => citationElements.set(id, element)}
      messageRef={(id, element) => messageElements.set(id, element)}
      onCitation={(messageId, referenceId) => {
        controller.activateReference(messageId, referenceId);
        if (!isDesktop()) setEvidenceOpen(true);
      }}
    />
  );
  const header = (
    <header class="border-b border-slate-200 p-3 lg:hidden">
      <div class="flex justify-between gap-2">
        <Button variant="outline" size="sm" onClick={() => setLibraryOpen(true)}>
          资料与会话
        </Button>
        <Button variant="outline" size="sm" onClick={() => setEvidenceOpen(true)}>
          引用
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
        library={
          <Show when={isDesktop()} fallback={<div class="hidden" />}>
            {library}
          </Show>
        }
        conversation={conversation}
        evidence={
          <Show when={isDesktop()} fallback={<div class="hidden" />}>
            {evidence}
          </Show>
        }
      />
      <Show when={!isDesktop()}>
        {drawer("left", libraryOpen(), setLibraryOpen, "资料与会话", library)}
        {drawer("right", evidenceOpen(), setEvidenceOpen, "引用", evidence)}
      </Show>
      <ManagementDialogs
        controller={controller}
        workspaceAction={workspaceAction()}
        sessionAction={sessionAction()}
        close={() => {
          setWorkspaceAction(null);
          setSessionAction(null);
        }}
      />
      <div class="sr-only" aria-live="polite">
        {announcement()}
      </div>
    </>
  );
}
