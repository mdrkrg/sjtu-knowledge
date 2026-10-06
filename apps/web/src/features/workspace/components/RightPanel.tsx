import { Tabs } from "@ark-ui/solid";
import type { WorkspaceController } from "../workspaceControllerTypes";
import { BoardPanel } from "./BoardPanel";
import { EvidencePanel, type EvidencePanelProps } from "./EvidencePanel";

interface RightPanelProps {
  controller: WorkspaceController;
  evidenceRef: EvidencePanelProps["evidenceRef"];
  onSection: EvidencePanelProps["onSection"];
  onSourceOpened(messageId: string): void;
}

export function RightPanel(props: RightPanelProps) {
  return (
    <aside class="workspace-card min-h-0 flex flex-col" data-workspace-panel="right">
      <Tabs.Root
        value={props.controller.state.rightPaneView}
        onValueChange={(details) =>
          props.controller.setRightPaneView(details.value as "evidence" | "board")
        }
        class="min-h-0 flex flex-1 flex-col"
      >
        <Tabs.List class="m-3 grid grid-cols-2 rounded-lg bg-slate-100 p-1">
          <Tabs.Trigger class="workspace-tab" value="evidence">
            原文
          </Tabs.Trigger>
          <Tabs.Trigger class="workspace-tab" value="board">
            卡片
          </Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="evidence" class="min-h-0 flex-1">
          <EvidencePanel
            controller={props.controller}
            evidenceRef={props.evidenceRef}
            onSection={props.onSection}
          />
        </Tabs.Content>
        <Tabs.Content value="board" class="min-h-0 flex-1 overflow-y-auto">
          <BoardPanel controller={props.controller} onSourceOpened={props.onSourceOpened} />
        </Tabs.Content>
      </Tabs.Root>
    </aside>
  );
}
