import { mount, StartClient } from "@solidjs/start/client";

const root = document.getElementById("app");
if (!root) {
  throw new Error("Root element #app not found. Unable to mount SolidStart application.");
}

const startClient = () => mount(() => <StartClient />, root);

export default startClient;

if (import.meta.env.DEV) startClient();
