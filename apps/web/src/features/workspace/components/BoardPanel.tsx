import { createSignal, For, Show } from "solid-js";
import type { WorkspaceController } from "../createWorkspaceController";

export function BoardPanel(props: { controller: WorkspaceController }) {
  const [draggedId, setDraggedId] = createSignal<string | null>(null);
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
    <section class="workspace-board" aria-label="看板">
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
        <p class="workspace-empty">加载看板中…</p>
      </Show>
      <Show when={workspace()?.cardStatus !== "loading" && !workspace()?.cards.length}>
        <p class="workspace-empty">当前工作区暂无看板输出</p>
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
            <p>{card.content}</p>
            <Show when={props.controller.canWriteWorkspace()}>
              <div class="workspace-board-controls">
                <button
                  type="button"
                  aria-label={`上移 ${card.content}`}
                  disabled={index() === 0 || workspace()?.cardStatus === "saving"}
                  onClick={() => move(card.id, -1)}
                >
                  上移
                </button>
                <button
                  type="button"
                  aria-label={`下移 ${card.content}`}
                  disabled={
                    index() === (workspace()?.cards.length ?? 0) - 1 ||
                    workspace()?.cardStatus === "saving"
                  }
                  onClick={() => move(card.id, 1)}
                >
                  下移
                </button>
              </div>
            </Show>
          </article>
        )}
      </For>
    </section>
  );
}
