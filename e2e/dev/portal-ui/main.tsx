import { render } from "solid-js/web";
import { App } from "./App";
import { createConsoleState } from "./state";
import "./styles.css";

const toolbar = document.getElementById("toolbar-root");
const controls = document.getElementById("controls-root");
const frame = document.getElementById("portal");
if (!toolbar || !controls || !(frame instanceof HTMLIFrameElement) || !frame.dataset.origin) {
  throw new Error("Portal console entry is incomplete");
}
const portalOrigin = frame.dataset.origin;

render(() => {
  const session = createConsoleState(frame, portalOrigin);
  return <App toolbar={toolbar} portalOrigin={portalOrigin} session={session} />;
}, controls);
