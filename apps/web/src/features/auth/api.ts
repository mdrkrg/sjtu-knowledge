import { api } from "@/lib/http";
import { bindPageSession, notePageSessionEnded } from "@/lib/session-context";
import type { ApiEnvelope, ApiError } from "@/shared/contracts";

export interface AuthSession {
  session_id: string;
  user: {
    id: string;
    username: string;
    email: string;
    avatar: string;
  };
  workspaces: Array<{
    id: string;
    name: string;
  }>;
  expires_at: string;
  absolute_expires_at: string;
}

export interface OAuthConfig {
  enabled: boolean;
  providerDisplayName: string;
}

export class AuthRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "AuthRequestError";
  }
}

async function readJson(response: Response): Promise<unknown> {
  return response.json().catch(() => undefined);
}

function isApiError(value: unknown): value is ApiError {
  if (!value || typeof value !== "object") return false;
  const envelope = value as Partial<ApiError>;
  return (
    envelope.success === false &&
    typeof envelope.error === "object" &&
    envelope.error !== null &&
    typeof envelope.error.message === "string"
  );
}

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  AUTH_EXPIRED: "登录已失效，请重新登录。",
  AUTH_PROVIDER_ERROR: "登录服务暂时不可用，请稍后重试。",
  AUTH_REQUIRED: "请先登录。",
  CSRF_REJECTED: "请求已失效，请刷新页面后重试。",
  INVALID_CREDENTIALS: "邮箱或密码不正确，请重新输入。",
  OAUTH_DISABLED: "统一认证登录未启用。",
};

function authErrorMessage(status: number, code?: string): string {
  if (code && AUTH_ERROR_MESSAGES[code]) return AUTH_ERROR_MESSAGES[code];
  if (status === 401) return "登录已失效，请重新登录。";
  if (status === 403) return "当前账号没有执行这项操作的权限。";
  if (status === 404) return "请求的内容不存在。";
  if (status >= 500) return "服务暂时不可用，请稍后重试。";
  return "登录请求失败，请重试。";
}

async function sessionRequest(path: string, init?: RequestInit): Promise<AuthSession> {
  const response = await api(path, {
    ...init,
    timeout: false,
    throwHttpErrors: false,
    headers: {
      Accept: "application/json",
      ...init?.headers,
    },
  });
  const body = await readJson(response);
  if (!response.ok) {
    const error = isApiError(body) ? body.error : undefined;
    notePageSessionEnded(error?.code);
    throw new AuthRequestError(response.status, authErrorMessage(response.status, error?.code));
  }
  const envelope = body as ApiEnvelope<AuthSession> | undefined;
  if (envelope?.success !== true || !envelope.data) {
    throw new AuthRequestError(response.status, "登录服务响应异常，请重试。");
  }
  bindPageSession(envelope.data.session_id);
  return envelope.data;
}

export async function fetchOAuthConfig(signal?: AbortSignal): Promise<OAuthConfig> {
  const response = await api.get("auth/oauth/config", {
    timeout: false,
    throwHttpErrors: false,
    signal,
  });
  const body = await readJson(response);
  const envelope = body as ApiEnvelope<OAuthConfig> | undefined;
  if (!response.ok || envelope?.success !== true || !envelope.data)
    throw new AuthRequestError(response.status, "统一认证服务暂时不可用，请稍后重试。");
  return envelope.data;
}

export function fetchAuthSession(signal?: AbortSignal): Promise<AuthSession> {
  return sessionRequest("auth/session", { method: "GET", signal });
}

export function login(email: string, password: string): Promise<AuthSession> {
  return sessionRequest("auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
}

export async function logout(): Promise<void> {
  const response = await api.post("auth/logout", {
    timeout: false,
    throwHttpErrors: false,
  });
  if (response.ok) return;
  const body = await readJson(response);
  const error = isApiError(body) ? body.error : undefined;
  throw new AuthRequestError(response.status, authErrorMessage(response.status, error?.code));
}
