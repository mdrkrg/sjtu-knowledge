import { createSignal } from "solid-js";

// Per-document, never localStorage: two tabs must not overwrite each other's binding.
let sessionId: string | undefined;

/** Every code that leaves this document without a usable session. */
const ENDED_CODES = new Set(["AUTH_SESSION_REPLACED", "AUTH_REQUIRED", "AUTH_EXPIRED"]);

/** Once the session is gone the page cannot rebind in place, so the workspace stops. */
const [sessionEnded, setSessionEnded] = createSignal(false);

export const pageSessionEnded = sessionEnded;

export function bindPageSession(id: string): void {
  sessionId = id;
}

export function resetPageSession(): void {
  sessionId = undefined;
  setSessionEnded(false);
}

/**
 * A session this document already bound is terminal once it disappears, whether
 * another entry replaced the cookie or the session was revoked/expired. A page
 * without a binding has nothing to lose: its first check still renders the gate.
 */
export function notePageSessionEnded(code?: string): void {
  if (sessionId !== undefined && code !== undefined && ENDED_CODES.has(code)) {
    setSessionEnded(true);
  }
}

export function pageSessionHeaders(): Record<string, string> {
  return sessionId ? { "X-App-Session-Id": sessionId } : {};
}
