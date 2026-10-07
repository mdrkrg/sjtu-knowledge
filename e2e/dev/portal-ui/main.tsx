import { render } from "solid-js/web";
import { App } from "./App";
import "./styles.css";

const toolbar = document.getElementById("toolbar-root");
if (!toolbar) throw new Error("Portal console entry is incomplete");
const dispose = render(() => <App />, toolbar);
import.meta.hot?.dispose(dispose);
