import "@unocss/reset/tailwind.css";
import "virtual:uno.css";
import "../styled-system/styles.css";
import "./styles/global.css";

import { render } from "solid-js/web";
import { App } from "./app/App";

const root = document.getElementById("root");

if (!root) {
  throw new Error("Root element #root was not found");
}

render(() => <App />, root);
