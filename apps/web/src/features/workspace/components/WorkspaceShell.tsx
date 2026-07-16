import { BookOpen, RefreshCw } from "lucide-solid";
import type { JSX } from "solid-js";
import { Button } from "@/components/ui";

interface WorkspaceShellProps {
  header: JSX.Element;
  library: JSX.Element;
  conversation: JSX.Element;
  rightPanel: JSX.Element;
  syncStatus: "idle" | "syncing";
  syncLabel: string;
  onSync(): void;
}

export function WorkspaceShell(props: WorkspaceShellProps) {
  return (
    <main class="workspace-page">
      <header class="workspace-topbar">
        <div class="workspace-brand">
          <span class="workspace-brand-mark" aria-hidden="true">
            <BookOpen size={18} />
          </span>
          <div>
            <h1>智能课程资料 AI 助手</h1>
          </div>
        </div>
        <div class="workspace-topbar-actions">
          <span class="workspace-connection-status">{props.syncLabel}</span>
          <Button
            variant="outline"
            size="sm"
            loading={props.syncStatus === "syncing"}
            onClick={props.onSync}
          >
            <RefreshCw size={16} />
            <span class="workspace-sync-label">同步 Canvas</span>
          </Button>
        </div>
      </header>
      <div class="workspace-grid">
        {props.library}
        <section class="workspace-card workspace-conversation-pane min-w-0">
          {props.header}
          {props.conversation}
        </section>
        {props.rightPanel}
      </div>
    </main>
  );
}
