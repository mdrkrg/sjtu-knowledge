import { configuredOrigin } from "../csrf";

/** Headers shared by every response on the LTI handoff path. */
export const LTI_NO_STORE_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};

export const LTI_ERROR_CODES = [
  "lti_ticket_used",
  "lti_invalid_ticket",
  "lti_course_unmapped",
  "lti_membership_missing",
  "lti_no_workspace",
  "lti_provider_unavailable",
  "lti_misconfigured",
] as const;

export type LtiErrorCode = (typeof LTI_ERROR_CODES)[number];

export class LtiHandoffError extends Error {
  constructor(
    readonly code: LtiErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = "LtiHandoffError";
  }
}

export function ltiErrorRedirect(code: LtiErrorCode): Response {
  const url = new URL("/", configuredOrigin());
  url.searchParams.set("lti_error", code);
  return new Response(null, {
    status: 303,
    headers: { ...LTI_NO_STORE_HEADERS, Location: url.href },
  });
}
