import { Menu } from "@ark-ui/solid";
import { ChevronDown, ExternalLink, RefreshCw } from "lucide-solid";
import { createResource, createSignal, Show } from "solid-js";
import type { CanvasSyncSummary } from "@/shared/contracts";
import * as backend from "../api";

export interface CanvasSyncState {
  status: "starting" | "settled" | "failed";
  summary?: CanvasSyncSummary;
  message?: string;
}

interface CanvasSyncMenuProps {
  workspaceId: string;
  state?: CanvasSyncState;
  onStateChange: (workspaceId: string, state: CanvasSyncState) => void;
}

function summaryMessage(summary: CanvasSyncSummary): string {
  const parts: string[] = [];
  if (summary.started > 0) parts.push(`已启动 ${summary.started} 项`);
  if (summary.alreadyRunning > 0) parts.push(`${summary.alreadyRunning} 项正在同步`);
  if (summary.inactive > 0) parts.push(`${summary.inactive} 项非活动`);
  if (summary.triggerFailed > 0) parts.push(`${summary.triggerFailed} 项启动失败`);
  if (summary.scanFailed > 0) parts.push(`${summary.scanFailed} 个知识库扫描失败`);
  return parts.length > 0 ? parts.join("；") : "没有需要同步的 Canvas 数据源";
}

export function CanvasSyncMenu(props: CanvasSyncMenuProps) {
  const [menuOpen, setMenuOpen] = createSignal(false);
  const [config] = createResource(menuOpen, async () => {
    try {
      return await backend.fetchCanvasDataSourceConfig();
    } catch {
      return { configured: false, url: null };
    }
  });
  const start = async () => {
    const workspaceId = props.workspaceId;
    props.onStateChange(workspaceId, { status: "starting" });
    try {
      const summary = await backend.syncCanvas(workspaceId);
      props.onStateChange(workspaceId, { status: "settled", summary });
    } catch (error) {
      props.onStateChange(workspaceId, {
        status: "failed",
        message: error instanceof Error ? error.message : "启动 Canvas 同步失败",
      });
    }
  };
  const openConfiguration = () => {
    const url = config()?.url;
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  };
  const hasFailures = () =>
    props.state?.status === "failed" ||
    Boolean(
      props.state?.summary &&
        (props.state.summary.triggerFailed > 0 || props.state.summary.scanFailed > 0),
    );
  const message = () => {
    if (props.state?.status === "starting") return "正在启动 Canvas 同步…";
    if (props.state?.status === "failed") return props.state.message ?? "启动 Canvas 同步失败";
    return props.state?.summary ? summaryMessage(props.state.summary) : null;
  };

  return (
    <div class="workspace-canvas-sync">
      <Menu.Root
        positioning={{ placement: "bottom-end", gutter: 8 }}
        onOpenChange={(details) => setMenuOpen(details.open)}
      >
        <Menu.Trigger class="workspace-canvas-trigger" aria-label="同步 Canvas">
          <RefreshCw size={16} aria-hidden="true" />
          <span>同步 Canvas</span>
          <ChevronDown size={14} aria-hidden="true" />
        </Menu.Trigger>
        <Menu.Positioner class="workspace-account-positioner">
          <Menu.Content class="workspace-account-menu workspace-canvas-menu">
            <Menu.Item
              value="configure"
              class="workspace-canvas-item"
              disabled={!config()?.configured}
              onClick={openConfiguration}
            >
              <ExternalLink size={16} aria-hidden="true" />
              配置数据源
            </Menu.Item>
            <Show when={!config.loading && !config()?.configured}>
              <p class="workspace-canvas-hint">管理员尚未配置数据源页面入口</p>
            </Show>
            <Menu.Item
              value="sync"
              class="workspace-canvas-item"
              disabled={props.state?.status === "starting"}
              onClick={() => void start()}
            >
              <RefreshCw size={16} aria-hidden="true" />
              {props.state?.status === "starting" ? "正在启动" : "立即同步"}
            </Menu.Item>
          </Menu.Content>
        </Menu.Positioner>
      </Menu.Root>
      <Show when={message()}>
        {(value) => (
          <p
            class={`workspace-canvas-status${hasFailures() ? " workspace-canvas-status-error" : ""}`}
            role={hasFailures() ? "alert" : "status"}
          >
            {value()}
          </p>
        )}
      </Show>
    </div>
  );
}
