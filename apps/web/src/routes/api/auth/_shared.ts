import { WeKnoraApiError, WeKnoraAuthError } from "@sjtu-knowledge/weknora-sdk";
import { isTimeoutError } from "ky";
import { authErrorResponse, clearAppSessionCookies } from "@/server/auth/session";
import type { ApiEnvelope, ApiError, WorkspaceRecord } from "@/shared/contracts";

export interface AuthSessionResponse {
  user: {
    id: string;
    username: string;
    email: string;
    avatar: string;
  };
  workspaces: WorkspaceRecord[];
  expires_at: string;
  absolute_expires_at: string;
}

export function authSessionResponse(
  user: AuthSessionResponse["user"],
  workspaces: WorkspaceRecord[],
  expiresAt: string,
  absoluteExpiresAt: string,
): ApiEnvelope<AuthSessionResponse> {
  return {
    success: true,
    data: {
      user,
      workspaces,
      expires_at: expiresAt,
      absolute_expires_at: absoluteExpiresAt,
    },
  };
}

export function apiError(
  status: number,
  code: string,
  message: string,
  retryable = false,
  clearCookie = false,
): Response {
  const body: ApiError = { success: false, error: { code, message, retryable } };
  const headers = new Headers();
  if (clearCookie) {
    for (const cookie of clearAppSessionCookies()) headers.append("Set-Cookie", cookie);
  }
  return Response.json(body, { status, headers });
}

export function authRouteError(error: unknown): Response {
  const sessionError = authErrorResponse(error);
  if (sessionError) return sessionError;
  if (error instanceof WeKnoraAuthError)
    return apiError(401, "AUTH_EXPIRED", "Authentication expired", false, true);
  if (isTimeoutError(error))
    return apiError(502, "AUTH_PROVIDER_ERROR", "Authentication provider unavailable", true);
  if (error instanceof WeKnoraApiError) {
    if (error.status === 401)
      return apiError(401, "INVALID_CREDENTIALS", "Invalid email or password");
    return apiError(502, "AUTH_PROVIDER_ERROR", "Authentication provider unavailable", true);
  }
  if (error instanceof Error && error.message === "Invalid credentials")
    return apiError(401, "INVALID_CREDENTIALS", "Invalid email or password");
  throw error;
}
