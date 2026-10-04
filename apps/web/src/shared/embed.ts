/**
 * Whether the app is running inside an iframe (the Canvas course placement).
 * Cross-origin frames cannot read window.top, so the access failure itself
 * proves embedding.
 *
 * Only the signed-out state needs this, where there is no session to read a
 * method from; every other LTI decision uses the session's `authMethod`.
 *
 * The portal carries the same helper for the Canvas user navigation placement
 * (`apps/provisioning-web/src/shared/embed.ts`); keep the two bodies in sync.
 */
export function isEmbeddedInIframe(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}
