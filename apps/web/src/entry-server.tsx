// @refresh reload
import { createHandler, type DocumentComponentProps, StartServer } from "@solidjs/start/server";
import type { JSX } from "solid-js";

function Document(props: DocumentComponentProps): JSX.Element {
  return (
    <html lang="zh-CN">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        {props.assets}
      </head>
      <body>
        <div id="app">{props.children}</div>
        {props.scripts}
      </body>
    </html>
  );
}
export default createHandler(() => <StartServer document={Document} />);
