import type { ConsoleState } from "./state";

export function Toolbar(props: { portalOrigin: string; session: ConsoleState }) {
  const badge = () => {
    const state = props.session.snapshot();
    return !state
      ? "读取中"
      : !state.ready
        ? "需要重置"
        : state.mode === "gallery"
          ? "状态示例"
          : "操作测试";
  };
  return (
    <header class="toolbar">
      <h1>Portal 开发沙箱</h1>
      <span
        id="world-status"
        class="badge mode-badge"
        data-color={props.session.snapshot()?.ready === false ? "amber" : "blue"}
        data-ready={props.session.snapshot()?.ready}
        title={props.session.snapshot()?.reason}
      >
        {badge()}
      </span>
      <div class="toolbar-actions">
        <button
          type="button"
          class="button"
          id="refresh"
          aria-label="刷新 Portal"
          title="刷新 Portal"
          onClick={props.session.refreshPortal}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12-1l2 6M4 12l2 6a7 7 0 0 0 12-1" />
          </svg>
          刷新
        </button>
        <a
          id="open-portal"
          class="button"
          href={`${props.portalOrigin}/courses`}
          target="_blank"
          rel="noopener"
          aria-label="新窗口打开 Portal"
          title="新窗口打开 Portal"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M14 3h7v7M21 3l-9 9M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5" />
          </svg>
          新窗口
        </a>
      </div>
    </header>
  );
}
