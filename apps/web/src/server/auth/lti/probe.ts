import { appPath } from "@/lib/app-path";
import { parseCookieHeader, sessionCookieAttributes } from "@/server/auth/session";

export const LTI_PROBE_COOKIE_PRODUCTION = "__Host-sjtu_lti_probe";
export const LTI_PROBE_COOKIE_DEVELOPMENT = "sjtu_lti_probe";

export function ltiProbeCookieName(): string {
  return process.env.NODE_ENV === "production"
    ? LTI_PROBE_COOKIE_PRODUCTION
    : LTI_PROBE_COOKIE_DEVELOPMENT;
}

export function ltiProbeCookie(): string {
  return `${ltiProbeCookieName()}=1; Path=/; ${sessionCookieAttributes()}; Max-Age=60`;
}

export function clearLtiProbeCookie(): string {
  return `${ltiProbeCookieName()}=; Path=/; ${sessionCookieAttributes()}; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

export function readLtiProbeCookie(request: Request): string | null {
  const value = parseCookieHeader(request.headers.get("cookie")).get(ltiProbeCookieName());
  return value || null;
}

export function ltiHandoffConfirmPath(ticket: string): string {
  return appPath(`api/auth/lti/handoff?ticket=${encodeURIComponent(ticket)}&confirm=1`);
}

function scriptSafeJson(value: string): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}

export function ltiProbePageHtml(confirmPath: string): string {
  if (!confirmPath.startsWith("/")) throw new Error("confirmPath must be root-relative");
  const confirm = scriptSafeJson(confirmPath);
  const cookieProbe = scriptSafeJson(appPath("api/auth/lti/cookie-probe"));
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>正在进入课程知识空间</title>
<style>
body { font-family: system-ui, sans-serif; display: grid; place-items: center; min-height: 100vh; margin: 0; color: #1f2937; }
main { text-align: center; padding: 2rem; max-width: 24rem; }
button { margin-top: 1rem; padding: 0.5rem 1.25rem; font-size: 1rem; cursor: pointer; }
</style>
</head>
<body>
<main>
<p id="lti-status" role="status">正在验证浏览器环境…</p>
<p id="lti-hint" hidden>当前浏览器不允许在嵌入页面中保存登录状态。可在新标签页中打开完整界面，票据有效期约两分钟，请尽快操作。</p>
<button id="lti-escape" type="button" hidden>在完整界面打开</button>
</main>
<script>
(function () {
  var confirmPath = ${confirm};
  var status = document.getElementById("lti-status");
  var hint = document.getElementById("lti-hint");
  var button = document.getElementById("lti-escape");
  function showEscape() {
    status.textContent = "请在下方按钮中打开完整界面继续。";
    hint.hidden = false;
    button.hidden = false;
  }
  button.addEventListener("click", function () { window.open(confirmPath, "_blank"); });
  fetch(${cookieProbe}, { cache: "no-store" })
    .then(function () { return fetch(${cookieProbe}, { cache: "no-store" }); })
    .then(function (response) { return response.json(); })
    .then(function (data) {
      if (data && data.supported) { window.location.replace(confirmPath); return; }
      showEscape();
    })
    .catch(showEscape);
})();
</script>
</body>
</html>
`;
}
