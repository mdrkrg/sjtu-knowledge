import { LtiHandoffError } from "./errors";

export function ltiHandoffEnabled(): boolean {
  return Boolean(process.env.LTI_HANDOFF_SHARED_SECRET);
}

export function ltiHandoffSecret(): string {
  const secret = process.env.LTI_HANDOFF_SHARED_SECRET;
  if (!secret) {
    throw new LtiHandoffError("lti_misconfigured", "LTI_HANDOFF_SHARED_SECRET must be configured");
  }
  return secret;
}
