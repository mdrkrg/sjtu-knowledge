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

interface ClaimIssue {
  code?: string;
  path: unknown[];
  message?: string;
}

export interface LtiFailureView {
  /** One-line human explanation used as the page lede. */
  summary: string;
  /** Actionable next step for the reader. */
  hint: string;
  /** Raw verifier output, pretty-printed; shown only when it adds information. */
  details: string | null;
}

interface FailureRule {
  /** Pattern for the verifier message, checked in order (first match wins). */
  match: RegExp;
  summary: string;
  hint: string;
}

const DEFAULT_HINT = "请回到 Canvas 重新进入本页面。若问题持续存在，请联系管理员。";

/**
 * Known failure shapes of the launch/login flow, deliberately ordered from
 * specific to general. Every message these rules cover originates in
 * launch-flow.ts or @lti-tool/core; anything unmatched falls back to the raw
 * verifier text so no cause is ever hidden.
 */
const FAILURE_RULES: FailureRule[] = [
  {
    match: /missing the email claim/,
    summary: "Canvas 没有发送邮箱（email），门户无法确认你的身份。",
    hint: "需要管理员在 Canvas 开发者密钥中开放 email 隐私权限后才能进入。",
  },
  {
    match: /Issuer mismatch|No issuer in (?:token|state)|issuer or client_id/,
    summary: "本次启动不是来自已配置的 Canvas 平台。",
    hint: "链接可能属于其他 Canvas 实例，或门户的 iss 配置已过期，请联系管理员。",
  },
  {
    match: /Invalid client_id/,
    summary: "Canvas 发送的 client_id 与门户配置不一致。",
    hint: "通常是 Canvas 开发者密钥与门户的 CANVAS_LTI_CLIENT_ID 未同步，请联系管理员。",
  },
  {
    match: /Nonce mismatch|Nonce was not issued/,
    summary: "本次启动的状态校验已失效。",
    hint: "通常是从 Canvas 打开到提交的间隔过长，或页面被重复刷新。请重新从 Canvas 进入本页面。",
  },
  {
    match: /No valid launch config/,
    summary: "找不到与本次启动匹配的 LTI 部署配置。",
    hint: "通常是该开发者密钥尚未部署到当前课程，请联系管理员。",
  },
  {
    match: /deployment id .*reserved/,
    summary: "Canvas 发送的 deployment_id 属于保留值，门户拒绝使用。",
    hint: "请联系管理员检查 Canvas 的部署配置。",
  },
  {
    match: /deployment id must be/,
    summary: "Canvas 发送的 deployment_id 格式不符合约定。",
    hint: "请联系管理员检查 Canvas 的部署配置。",
  },
  {
    match: /missing the deployment_id claim/,
    summary: "启动令牌缺少 deployment_id，无法确定所属部署。",
    hint: "请确认课程使用的是 LTI 1.3 部署；若持续出现，请联系管理员。",
  },
  {
    match: /too many auto-captured/,
    summary: "门户自动登记的 LTI 部署数量已达上限，暂时停止接受新部署。",
    hint: "请联系管理员清理自动登记的部署记录后重试。",
  },
  {
    match: /failed to register the LTI deployment/,
    summary: "门户无法登记本次 LTI 部署。",
    hint: "请稍后重试；若持续失败，请联系管理员检查门户数据库。",
  },
  {
    match: /Login initiation failed/,
    summary: "门户无法向 Canvas 发起登录跳转。",
    hint: "通常是门户与 Canvas 之间的 JWKS 或网络异常，请稍后重试并联系管理员。",
  },
  {
    match: /missing id_token or state/,
    summary: "启动请求不完整，缺少 id_token 或 state。",
    hint: DEFAULT_HINT,
  },
  {
    match: /not a valid JWT/,
    summary: "启动令牌（id_token）格式无效。",
    hint: DEFAULT_HINT,
  },
];

/**
 * Claims Canvas sends as an explicit null when a user or course has no SIS id.
 * An explicit null fails `.optional()`, so these are the usual launch blockers.
 */
const CLAIM_LABELS: Record<string, string> = {
  "https://purl.imsglobal.org/spec/lti/claim/lis.person_sourcedid": "person_sourcedid（SIS 账号）",
  "https://purl.imsglobal.org/spec/lti/claim/custom.sis_user_id": "sis_user_id（学号）",
  "https://purl.imsglobal.org/spec/lti/claim/lis.course_section_sourcedid":
    "course_section_sourcedid（课程 SIS ID）",
};

const NULL_IDENTITY_HINT =
  "这通常意味着该 Canvas 账号还没有绑定学号（SIS ID），或 Canvas 端的 LTI 自定义字段尚未配置。请先在 Canvas 中确认账号已绑定 jAccount 学号，再重新进入本页面。";

interface ExtractedIssues {
  /** Message text before the JSON payload, with the `[LTI]` marker removed. */
  text: string;
  issues: ClaimIssue[];
  /** Pretty-printed payload for the collapsed details block. */
  json: string;
}

/**
 * Extract the JSON issue array embedded in a ZodError message, if present.
 * @lti-tool/core renders those as `[LTI] Launch verification failed: [{...}]`,
 * so the marker has to go before the array can be located.
 */
function extractClaimIssues(message: string): ExtractedIssues | null {
  const text = message.replace(/^\[LTI\]\s*/u, "").trim();
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start === -1 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    if (!Array.isArray(parsed)) return null;
    const issues = parsed.filter(
      (issue): issue is ClaimIssue =>
        typeof issue === "object" && issue !== null && Array.isArray((issue as ClaimIssue).path),
    );
    if (issues.length === 0) return null;
    return { text: text.slice(0, start).trim(), issues, json: JSON.stringify(issues, null, 2) };
  } catch {
    return null;
  }
}

function missingClaimLabels(issues: ClaimIssue[]): string[] {
  const labels = new Set<string>();
  for (const issue of issues) {
    if (issue.code !== "invalid_type") continue;
    if (!issue.message?.includes("received null")) continue;
    const key = issue.path.map(String).join(".");
    labels.add(CLAIM_LABELS[key] ?? String(issue.path.at(-1) ?? key));
  }
  return [...labels];
}

/** First rule whose pattern matches the verifier text. */
function matchRule(text: string): FailureRule | null {
  return FAILURE_RULES.find((rule) => rule.match.test(text)) ?? null;
}

/** Split a verifier message into a readable lede, hint, and optional raw detail. */
export function describeLtiFailure(message: string): LtiFailureView {
  const extracted = extractClaimIssues(message);
  if (!extracted) {
    const raw = message.replace(/^\[LTI\]\s*/u, "").trim() || "本次启动未通过校验。";
    const rule = matchRule(raw);
    return rule
      ? { summary: rule.summary, hint: rule.hint, details: raw }
      : { summary: raw, hint: DEFAULT_HINT, details: null };
  }

  // Explicit nulls are the common blocker: Canvas omits SIS ids as null, which
  // `.optional()` rejects. Name the fields instead of dumping the issue array.
  const missing = missingClaimLabels(extracted.issues);
  if (missing.length > 0) {
    return {
      summary: `Canvas 没有发送必要的身份字段：${missing.join("、")}。`,
      hint: NULL_IDENTITY_HINT,
      details: extracted.json,
    };
  }

  const rule = matchRule(extracted.text);
  return {
    summary: rule?.summary ?? "本次启动未通过信息校验：Canvas 发送的字段缺失或格式不符合预期。",
    hint: rule?.hint ?? DEFAULT_HINT,
    details: extracted.json,
  };
}

export function renderLtiErrorPage(message: string): string {
  const { summary, hint, details } = describeLtiFailure(message);
  const detailsBlock = details
    ? `<details>
    <summary>详细信息</summary>
    <pre>${escapeHtml(details)}</pre>
  </details>`
    : "";
  return `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>无法进入课程供给门户</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 1.5rem; background: #f8fafc; color: #1f2933; }
  main { width: 100%; max-width: 34rem; padding: 1.75rem 2rem; background: #fff; border: 1px solid #e4e7eb; border-radius: 12px; }
  h1 { margin: 0 0 0.75rem; font-size: 1.25rem; }
  p { margin: 0 0 0.75rem; color: #52606d; line-height: 1.7; }
  .hint { font-size: 0.9rem; }
  details { margin-top: 1.25rem; padding-top: 0.75rem; border-top: 1px solid #e4e7eb; }
  summary { cursor: pointer; font-size: 0.85rem; color: #52606d; }
  pre { margin: 0.75rem 0 0; padding: 0.75rem; max-height: 18rem; overflow: auto; background: #f4f4f4; border-radius: 8px; font-size: 0.75rem; line-height: 1.5; white-space: pre-wrap; word-break: break-word; }
</style>
</head>
<body>
<main>
  <h1>无法进入课程供给门户</h1>
  <p>${escapeHtml(summary)}</p>
  <p class="hint">${escapeHtml(hint)}</p>
  ${detailsBlock}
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
