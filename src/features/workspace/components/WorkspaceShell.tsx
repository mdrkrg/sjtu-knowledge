import type { JSX } from "solid-js";

interface WorkspaceShellProps {
  header: JSX.Element;
  library: JSX.Element;
  conversation: JSX.Element;
  evidence: JSX.Element;
}

export function WorkspaceShell(props: WorkspaceShellProps) {
  return (
    <main class="workspace-page h-dvh bg-slate-100 p-3 text-slate-800">
      <div class="workspace-grid h-full">
        {props.library}
        <section class="workspace-card min-w-0">
          {props.header}
          {props.conversation}
        </section>
        {props.evidence}
      </div>
    </main>
  );
}
