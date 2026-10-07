import { Portal } from "solid-js/web";
import { ControlsPanel } from "./ControlsPanel";
import type { ConsoleState } from "./state";
import { Toolbar } from "./Toolbar";

export function App(props: { toolbar: HTMLElement; portalOrigin: string; session: ConsoleState }) {
  return (
    <>
      <Portal mount={props.toolbar}>
        <Toolbar portalOrigin={props.portalOrigin} session={props.session} />
      </Portal>
      <ControlsPanel session={props.session} />
    </>
  );
}
