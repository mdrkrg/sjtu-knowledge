import type { LtiFlowError } from "./launch-flow";

/**
 * Minimal HTTP helpers for the LTI entry routes. Errors render a
 * self-contained HTML page because the routes run inside a Canvas iframe
 * where the portal's own chrome is not reachable yet.
 */

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] ?? ch;
  });
}

export function renderLtiErrorPage(message: string): string {
  return `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>无法进入课程供给门户</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 0; display: grid; place-items: center; min-height: 100vh; color: #1f2933; }
  main { max-width: 32rem; padding: 2rem; text-align: center; }
  h1 { font-size: 1.25rem; }
  p { color: #52606d; line-height: 1.6; }
  code { background: #f4f4f4; padding: 0.1rem 0.4rem; border-radius: 4px; font-size: 0.85em; word-break: break-all; }
</style>
</head>
<body>
<main>
  <h1>无法进入课程供给门户</h1>
  <p>${escapeHtml(message)}</p>
  <p>请回到 Canvas 重新进入本页面。若问题持续存在，请联系管理员。</p>
</main>
</body>
</html>
`;
}

export function ltiErrorResponse(error: LtiFlowError): Response {
  return new Response(renderLtiErrorPage(error.message), {
    status: error.status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export function ltiUnavailableResponse(): Response {
  return new Response(renderLtiErrorPage("LTI 登录服务暂时不可用。"), {
    status: 500,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

/** Canvas form_post submissions are application/x-www-form-urlencoded. */
export async function readBodyParams(request: Request): Promise<URLSearchParams> {
  return new URLSearchParams(await request.text());
}
