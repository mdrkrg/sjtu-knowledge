import { For, Show, createMemo, createSignal } from "solid-js";
import type { WorkspaceController } from "../createWorkspaceController";

interface EvidencePanelProps {
  controller: WorkspaceController;
  evidenceRef(id: string, element: HTMLElement): void;
  snippetRef(id: string, element: HTMLButtonElement): void;
  onSnippet(messageId: string, referenceId: string): void;
}

export function EvidencePanel(props: EvidencePanelProps) {
  const [expanded, setExpanded] = createSignal<string | null>(null);
  const evidence = createMemo(() => {
    const workspace = props.controller.activeWorkspace();
    const session = props.controller.activeSession();
    if (!workspace || !session) return [];
    const groups = new Map<
      string,
      {
        file: (typeof workspace.files)[number];
        entries: { messageId: string; referenceId: string; ordinal: number; snippetId: string }[];
      }
    >();
    for (const message of session.messages) {
      for (const reference of message.references ?? []) {
        const file = workspace.files.find((item) => item.id === reference.fileId);
        const snippet = file?.snippets.find((item) => item.id === reference.snippetId);
        if (!file || !snippet) continue;
        const group = groups.get(file.id) ?? { file, entries: [] };
        group.entries.push({
          messageId: message.id,
          referenceId: reference.id,
          ordinal: reference.ordinal,
          snippetId: snippet.id,
        });
        groups.set(file.id, group);
      }
    }
    return [...groups.values()];
  });
  return (
    <aside class="workspace-card min-h-0 flex flex-col">
      <header class="border-b border-slate-200 p-4">
        <p class="workspace-eyebrow">会话证据</p>
        <h2 class="mt-1 text-base font-semibold">引用</h2>
      </header>
      <div class="min-h-0 flex-1 overflow-y-auto p-3">
        <Show when={evidence().length} fallback={<p class="workspace-empty">当前会话暂无引用</p>}>
          <For each={evidence()}>
            {(group) => {
              const active = () =>
                Boolean(
                  props.controller.state.activeReference?.referenceId &&
                    group.entries.some(
                      (entry) =>
                        entry.referenceId === props.controller.state.activeReference?.referenceId,
                    ),
                );
              const open = () => expanded() === group.file.id || active();
              return (
                <section
                  ref={(element) => props.evidenceRef(group.file.id, element)}
                  class="overflow-hidden rounded-lg border border-slate-200"
                >
                  <button
                    class="flex w-full items-start justify-between gap-3 p-3 text-left"
                    type="button"
                    aria-expanded={open()}
                    aria-controls={`evidence-${group.file.id}`}
                    onClick={() => setExpanded(open() ? null : group.file.id)}
                  >
                    <span>
                      <span class="block font-semibold">{group.file.name}</span>
                      <span class="mt-1 block text-xs text-slate-500">
                        引用 {group.entries.length} 次
                      </span>
                    </span>
                    <span class="workspace-status">{group.entries[0].ordinal}</span>
                  </button>
                  <Show when={open()}>
                    <div id={`evidence-${group.file.id}`} class="border-t border-slate-200 p-3">
                      <For each={group.entries}>
                        {(entry) => {
                          const snippet = group.file.snippets.find(
                            (item) => item.id === entry.snippetId,
                          );
                          return (
                            <button
                              ref={(element) => props.snippetRef(entry.referenceId, element)}
                              type="button"
                              class={`workspace-snippet ${props.controller.state.activeReference?.referenceId === entry.referenceId ? "workspace-highlight" : ""}`}
                              onClick={() => props.onSnippet(entry.messageId, entry.referenceId)}
                            >
                              {snippet?.locator}：{snippet?.text}
                            </button>
                          );
                        }}
                      </For>
                    </div>
                  </Show>
                </section>
              );
            }}
          </For>
        </Show>
      </div>
    </aside>
  );
}
