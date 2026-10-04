/**
 * Whether the portal is running inside an iframe (the Canvas user
 * navigation placement). Cross-origin frames cannot read
 * window.top, so the access failure itself proves embedding.
 *
 * The web app carries the same helper for the Canvas course placement
 * (`apps/web/src/shared/embed.ts`); keep the two bodies in sync.
 */
export function isEmbeddedInIframe(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}
