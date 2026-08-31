import { afterEach, describe, expect, it, vi } from "vitest";
import { LTI_ERROR_CODES, LtiHandoffError, ltiErrorRedirect } from "./errors";

describe("LTI handoff error contract", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("defines the documented handoff error codes", () => {
    expect([...LTI_ERROR_CODES]).toEqual([
      "lti_ticket_used",
      "lti_invalid_ticket",
      "lti_course_unmapped",
      "lti_membership_missing",
      "lti_no_workspace",
      "lti_provider_unavailable",
      "lti_misconfigured",
    ]);
  });

  it("carries the code on the error and defaults the message", () => {
    const error = new LtiHandoffError("lti_course_unmapped");
    expect(error.code).toBe("lti_course_unmapped");
    expect(error.name).toBe("LtiHandoffError");
    expect(error.message).toBe("lti_course_unmapped");
  });

  it("keeps a custom message when provided", () => {
    const error = new LtiHandoffError("lti_provider_unavailable", "upstream timed out");
    expect(error.message).toBe("upstream timed out");
  });

  it("redirects to the landing page with the code and no-store headers", () => {
    vi.stubEnv("APP_PUBLIC_ORIGIN", "http://localhost:3000");
    const response = ltiErrorRedirect("lti_membership_missing");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/?lti_error=lti_membership_missing",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });
});
