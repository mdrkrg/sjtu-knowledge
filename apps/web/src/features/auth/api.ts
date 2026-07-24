import type { ApiEnvelope, ApiError } from "@/shared/contracts";

export interface AuthSession {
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

async function sessionRequest(path: string, init?: RequestInit): Promise<AuthSession> {
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
    headers: {
      Accept: "application/json",
      ...init?.headers,
    },
  });
  const body = await readJson(response);
  if (!response.ok) {
    throw new AuthRequestError(
      response.status,
      isApiError(body) ? body.error.message : "Authentication request failed",
    );
  }
  const envelope = body as ApiEnvelope<AuthSession> | undefined;
  if (envelope?.success !== true || !envelope.data) {
    throw new AuthRequestError(
      response.status,
      "Authentication service returned an invalid response",
    );
  }
  return envelope.data;
}

export async function fetchOAuthConfig(signal?: AbortSignal): Promise<OAuthConfig> {
  const response = await fetch("/api/auth/oauth/config", {
    method: "GET",
    credentials: "same-origin",
    headers: { Accept: "application/json" },
    signal,
  });
  const body = await readJson(response);
  const envelope = body as ApiEnvelope<OAuthConfig> | undefined;
  if (!response.ok || envelope?.success !== true || !envelope.data)
    throw new AuthRequestError(response.status, "Single sign-on is unavailable");
  return envelope.data;
}

export function fetchAuthSession(signal?: AbortSignal): Promise<AuthSession> {
  return sessionRequest("/api/auth/session", { method: "GET", signal });
}

export function login(email: string, password: string): Promise<AuthSession> {
  return sessionRequest("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
}

export async function logout(): Promise<void> {
  const response = await fetch("/api/auth/logout", {
    method: "POST",
    credentials: "same-origin",
    headers: { Accept: "application/json" },
  });
  if (response.ok) return;
  const body = await readJson(response);
  throw new AuthRequestError(
    response.status,
    isApiError(body) ? body.error.message : "Unable to sign out",
  );
}
