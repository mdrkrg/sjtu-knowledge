import { AuthSessionError } from "./session";

const SAFE_METHODS: Record<string, true> = {
  GET: true,
  HEAD: true,
  OPTIONS: true,
};

export function configuredOrigin(): string {
  const value = process.env.APP_PUBLIC_ORIGIN;
  if (!value) throw new Error("APP_PUBLIC_ORIGIN must be configured");
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("APP_PUBLIC_ORIGIN must be an exact URL origin");
  }
  if (parsed.origin !== value) throw new Error("APP_PUBLIC_ORIGIN must be an exact URL origin");
  return value;
}

export function requireCsrf(request: Request): void {
  if (SAFE_METHODS[request.method.toUpperCase()]) return;
  const origin = request.headers.get("origin");
  if (!origin || origin !== configuredOrigin()) throw new AuthSessionError("CSRF_REJECTED");
}

export const assertTrustedOrigin = requireCsrf;
