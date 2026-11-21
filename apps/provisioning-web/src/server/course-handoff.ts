import { z } from "zod";

const token = z.string().min(1);
const redeemedTicket = z.object({
  context_id: token,
  route: token,
});
const confirmation = z.object({ code: token });

const privateHeaders = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

function failure(status: number, message: string): Response {
  return new Response(message, { status, headers: privateHeaders });
}

function base(raw: string | undefined, browser: boolean): URL {
  const url = new URL(raw ?? "");
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (browser &&
      url.protocol !== "https:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
  )
    throw new Error("Invalid WeKnora base URL");
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url;
}

// Only the S2S response supplies a course key. Never read a teacher session,
// accept a browser-supplied tenant/return URL, or handle student session tokens.
export async function courseHandoff(
  request: Request,
  resolveTenant: (contextId: string) => Promise<string | null>,
  send: typeof fetch = fetch,
): Promise<Response> {
  const config = (() => {
    const secret = process.env.LTI_HANDOFF_SHARED_SECRET;
    if (!secret) {
      return null;
    }

    try {
      return {
        secret,
        api: base(process.env.WEKNORA_BASE_URL, false),
        frontend: base(process.env.WEKNORA_FRONTEND_URL, true),
      };
    } catch {
      return null;
    }
  })();

  if (!config) {
    return failure(503, "课程知识空间入口配置有误，暂时无法打开。请联系平台管理员。");
  }

  const tickets = new URL(request.url).searchParams.getAll("ticket");
  const ticket = tickets[0];
  if (!ticket || tickets.length !== 1) {
    return failure(400, "登录凭证无效，请从课程重新进入。");
  }

  const { api, frontend, secret } = config;
  const post = (path: string, body: object) =>
    send(new URL(path, api), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  try {
    const redeemed = await post("lti/course/redeem", { ticket });
    if (redeemed.status === 410) return failure(410, "登录凭证已失效，请从课程重新进入。");
    if (!redeemed.ok) throw new Error("redeem failed");

    const { context_id, route } = redeemedTicket.parse(await redeemed.json());
    const mapped = await resolveTenant(context_id);
    const tenant = Number(mapped);
    if (!mapped || !/^[1-9]\d*$/.test(mapped) || !Number.isSafeInteger(tenant)) {
      return failure(404, "未找到本课程的工作区，请联系管理员。");
    }

    const confirmed = await post("lti/course/confirm", { route, tenant_id: tenant });
    if (confirmed.status === 410) {
      return failure(410, "登录凭证已失效，请从课程重新进入。");
    }
    if (!confirmed.ok) {
      throw new Error("confirmation failed");
    }

    const { code } = confirmation.parse(await confirmed.json());
    frontend.hash = new URLSearchParams({ course_lti_code: code }).toString();

    return new Response(null, {
      status: 303,
      headers: { ...privateHeaders, Location: frontend.href },
    });
  } catch {
    // Never include upstream errors, URLs, request bodies or credentials.
    return failure(502, "课程服务暂不可用，请稍后从课程重新进入。");
  }
}
