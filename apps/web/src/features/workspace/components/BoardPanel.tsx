import { Dialog } from "@ark-ui/solid";
import { ArrowDown, ArrowUp, ArrowUpRight, Pencil, Trash2 } from "lucide-solid";
import { createSignal, For, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { Button } from "@/components/ui";
import type { WorkspaceController } from "../workspaceControllerTypes";

export function BoardPanel(props: {
  controller: WorkspaceController;
  onSourceOpened(messageId: string): void;
}) {
  const [draggedId, setDraggedId] = createSignal<string | null>(null);
  const [editingId, setEditingId] = createSignal<string | null>(null);
  const [deletingId, setDeletingId] = createSignal<string | null>(null);
  const [editorContent, setEditorContent] = createSignal("");
  const [saving, setSaving] = createSignal(false);
  const workspace = () => props.controller.activeWorkspace();
  const move = (id: string, direction: -1 | 1) => {
    const cards = workspace()?.cards ?? [];
    const index = cards.findIndex((card) => card.id === id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= cards.length) return;
    const ids = cards.map((card) => card.id);
    [ids[index], ids[target]] = [ids[target], ids[index]];
    void props.controller.reorderCards(ids);
  };
  return (
    <section class="workspace-board" aria-label="卡片">
      <Show when={workspace()?.cardError}>
        {(error) => (
          <div role="alert" class="workspace-card-error">
            {error()}{" "}
            <button type="button" onClick={() => void props.controller.loadCards()}>
              重试
            </button>
          </div>
        )}
      </Show>
      <Show when={workspace()?.cardStatus === "loading"}>
        <p class="workspace-empty">加载卡片中…</p>
      </Show>
      <Show when={workspace()?.cardStatus !== "loading" && !workspace()?.cards.length}>
        <p class="workspace-empty">当前工作区暂无卡片</p>
      </Show>
      <Show when={workspace()?.cards.some((card) => card.sourceStatus === "idle")}>
        <p class="workspace-board-hint">
          <ArrowUpRight size={15} aria-hidden="true" />
          点击卡片可回到原文
        </p>
      </Show>
      <For each={workspace()?.cards ?? []}>
        {(card, index) => (
          <article
            class="workspace-board-card"
            draggable={props.controller.canWriteWorkspace() && workspace()?.cardStatus !== "saving"}
            onDragStart={(event) => {
              if (!event.dataTransfer) return;
              event.dataTransfer.setData("text/plain", card.id);
              event.dataTransfer.effectAllowed = "move";
              setDraggedId(card.id);
            }}
            onDragOver={(event) => props.controller.canWriteWorkspace() && event.preventDefault()}
            onDrop={(event) => {
              if (!props.controller.canWriteWorkspace()) return;
              event.preventDefault();
              const from = draggedId();
              const cards = workspace()?.cards ?? [];
              if (!from || from === card.id || !cards.some((item) => item.id === from)) return;
              const ids = cards.map((item) => item.id);
              const source = ids.indexOf(from);
              const target =
                index() +
                (event.currentTarget.getBoundingClientRect().top +
                  event.currentTarget.getBoundingClientRect().height / 2 <
                event.clientY
                  ? 1
                  : 0);
              ids.splice(source, 1);
              ids.splice(source < target ? target - 1 : target, 0, from);
              void props.controller.reorderCards(ids);
              setDraggedId(null);
            }}
            onDragEnd={() => setDraggedId(null)}
          >
            <Show
              when={card.sourceStatus === "idle"}
              fallback={
                <div class="workspace-board-card-content workspace-board-card-unavailable">
                  <p>{card.content}</p>
                  <span>来源不可用</span>
                </div>
              }
            >
              <button
                type="button"
                class="workspace-board-card-content"
                title="回到原文"
                onClick={async () => {
                  const messageId = await props.controller.openCardSource(card.id);
                  if (messageId) props.onSourceOpened(messageId);
                }}
              >
                <span>{card.content}</span>
                <ArrowUpRight size={16} aria-hidden="true" />
              </button>
            </Show>
            <Show when={props.controller.canWriteWorkspace()}>
              <div class="workspace-board-controls">
                <button
                  type="button"
                  aria-label={`上移 ${card.content}`}
                  title="上移"
                  disabled={index() === 0 || workspace()?.cardStatus === "saving"}
                  onClick={() => move(card.id, -1)}
                >
                  <ArrowUp size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`下移 ${card.content}`}
                  title="下移"
                  disabled={
                    index() === (workspace()?.cards.length ?? 0) - 1 ||
                    workspace()?.cardStatus === "saving"
                  }
                  onClick={() => move(card.id, 1)}
                >
                  <ArrowDown size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`编辑卡片 ${card.content}`}
                  title="编辑卡片"
                  onClick={() => {
                    setEditorContent(card.content);
                    setEditingId(card.id);
                  }}
                >
                  <Pencil size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`删除卡片 ${card.content}`}
                  title="删除卡片"
                  onClick={() => setDeletingId(card.id)}
                >
                  <Trash2 size={15} aria-hidden="true" />
                </button>
              </div>
            </Show>
          </article>
        )}
      </For>
      <Show when={editingId()}>
        <Dialog.Root
          open
          onOpenChange={(details) => !saving() && !details.open && setEditingId(null)}
        >
          <Portal>
            <Dialog.Backdrop class="workspace-drawer-backdrop" />
            <Dialog.Positioner class="workspace-dialog-positioner">
              <Dialog.Content class="workspace-dialog">
                <Dialog.Title>编辑卡片</Dialog.Title>
                <label class="workspace-card-editor-label">
                  卡片内容
                  <textarea
                    class="workspace-input workspace-card-editor"
                    value={editorContent()}
                    onInput={(event) => setEditorContent(event.currentTarget.value)}
                  />
                </label>
                <div class="workspace-dialog-actions">
                  <button type="button" disabled={saving()} onClick={() => setEditingId(null)}>
                    取消
                  </button>
                  <Button
                    type="button"
                    variant="solid"
                    loading={saving()}
                    disabled={!editorContent().trim() || saving()}
                    onClick={async () => {
                      const id = editingId();
                      if (!id) return;
                      setSaving(true);
                      const updated = await props.controller.updateCard(id, editorContent());
                      setSaving(false);
                      if (updated) setEditingId(null);
                    }}
                  >
                    保存
                  </Button>
                </div>
              </Dialog.Content>
            </Dialog.Positioner>
          </Portal>
        </Dialog.Root>
      </Show>
      <Show when={deletingId()}>
        <Dialog.Root
          open
          onOpenChange={(details) => !saving() && !details.open && setDeletingId(null)}
        >
          <Portal>
            <Dialog.Backdrop class="workspace-drawer-backdrop" />
            <Dialog.Positioner class="workspace-dialog-positioner">
              <Dialog.Content class="workspace-dialog">
                <Dialog.Title>删除卡片</Dialog.Title>
                <p>删除后无法恢复。</p>
                <div class="workspace-dialog-actions">
                  <Button
                    type="button"
                    variant="outline"
                    class="workspace-dialog-cancel"
                    disabled={saving()}
                    onClick={() => setDeletingId(null)}
                  >
                    取消
                  </Button>
                  <Button
                    type="button"
                    variant="solid"
                    class="workspace-dialog-confirm-danger"
                    loading={saving()}
                    disabled={saving()}
                    onClick={async () => {
                      const id = deletingId();
                      if (!id) return;
                      setSaving(true);
                      const deleted = await props.controller.deleteCard(id);
                      setSaving(false);
                      if (deleted) setDeletingId(null);
                    }}
                  >
                    确认
                  </Button>
                </div>
              </Dialog.Content>
            </Dialog.Positioner>
          </Portal>
        </Dialog.Root>
      </Show>
    </section>
  );
}
